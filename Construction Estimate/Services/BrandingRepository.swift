//
//  BrandingRepository.swift
//  Construction Estimate
//
//  Logo library (`business_logos` + private bucket `business-assets` at
//  `<org>/logos/<uuid>.png|jpg`) and the business default document theme
//  (`business_profiles.document_theme`), with a small on-device cache so
//  PDFs keep their branding offline.
//

import Foundation
import Observation
import Supabase
import UIKit

// MARK: - Model

struct BusinessLogo: Identifiable, Codable, Equatable, Hashable {
    let id: UUID
    var displayName: String
    let storagePath: String
    let mimeType: String
    var width: Int?
    var height: Int?
    var sortOrder: Int

    private enum CodingKeys: String, CodingKey {
        case id
        case displayName = "display_name"
        case storagePath = "storage_path"
        case mimeType = "mime_type"
        case width, height
        case sortOrder = "sort_order"
    }
}

enum BrandingError: LocalizedError {
    case unreadableImage
    case libraryFull
    case businessProfileMissing

    var errorDescription: String? {
        switch self {
        case .unreadableImage:
            return L("That image couldn’t be read. Try a PNG or JPEG.")
        case .libraryFull:
            return L("You can keep up to %@ logos. Delete one to add another.", "\(BrandingStore.maxLogos)")
        case .businessProfileMissing:
            return L("Save your business details first, then try again.")
        }
    }
}

// MARK: - Repository

private struct BusinessLogoPayload: Encodable {
    let id: UUID
    let organization_id: UUID
    let storage_path: String
    let display_name: String
    let mime_type: String
    let width: Int
    let height: Int
    let sort_order: Int
}

private struct BusinessLogoRenamePayload: Encodable {
    let display_name: String
}

private struct DocumentThemePatch: Encodable {
    let document_theme: DocumentTheme
}

private struct OrganizationIDRow: Decodable {
    let organization_id: UUID
}

/// Counts the keys of a JSON object without caring about their values, so an
/// empty `{}` theme (never customized) can be told apart from a saved one.
private struct JSONObjectKeyCount: Decodable {
    let count: Int

    private struct AnyKey: CodingKey {
        var stringValue: String
        var intValue: Int? { nil }
        init?(stringValue: String) { self.stringValue = stringValue }
        init?(intValue: Int) { return nil }
    }

    init(from decoder: Decoder) throws {
        count = (try? decoder.container(keyedBy: AnyKey.self).allKeys.count) ?? 0
    }
}

private struct DocumentThemeRow: Decodable {
    let theme: DocumentTheme
    let isCustomized: Bool

    private enum CodingKeys: String, CodingKey {
        case document_theme
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        theme = (try? container.decodeIfPresent(DocumentTheme.self, forKey: .document_theme)) ?? DocumentTheme()
        let keys = try? container.decodeIfPresent(JSONObjectKeyCount.self, forKey: .document_theme)
        isCustomized = (keys?.count ?? 0) > 0
    }
}

struct PreparedLogo {
    let data: Data
    let mimeType: String
    let width: Int
    let height: Int

    var fileExtension: String { mimeType == "image/png" ? "png" : "jpg" }
}

enum BrandingRepository {
    static let bucket = "business-assets"
    static let maxLogoDimension: CGFloat = 1024

    static func listLogos() async throws -> [BusinessLogo] {
        try await supabase
            .from("business_logos")
            .select("id, display_name, storage_path, mime_type, width, height, sort_order")
            .order("sort_order", ascending: true)
            .order("created_at", ascending: true)
            .execute()
            .value
    }

    static func downloadLogo(_ logo: BusinessLogo) async throws -> Data {
        try await supabase.storage
            .from(bucket)
            .download(path: logo.storagePath)
    }

    /// Downscales to at most 1024 px. Images with an alpha channel stay PNG so
    /// transparency survives; opaque images are stored as JPEG.
    static func prepareLogo(_ rawData: Data) -> PreparedLogo? {
        guard let source = UIImage(data: rawData), source.size.width > 0, source.size.height > 0 else {
            return nil
        }
        let hasAlpha: Bool = {
            guard let alpha = source.cgImage?.alphaInfo else { return true }
            switch alpha {
            case .first, .last, .premultipliedFirst, .premultipliedLast, .alphaOnly: return true
            default: return false
            }
        }()
        let scale = min(1, maxLogoDimension / max(source.size.width, source.size.height))
        let size = CGSize(
            width: max(1, (source.size.width * scale).rounded()),
            height: max(1, (source.size.height * scale).rounded())
        )
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = !hasAlpha
        let image = UIGraphicsImageRenderer(size: size, format: format).image { _ in
            source.draw(in: CGRect(origin: .zero, size: size))
        }
        let data: Data?
        let mimeType: String
        if hasAlpha {
            data = image.pngData()
            mimeType = "image/png"
        } else {
            data = image.jpegData(compressionQuality: 0.9)
            mimeType = "image/jpeg"
        }
        guard let data else { return nil }
        return PreparedLogo(data: data, mimeType: mimeType, width: Int(size.width), height: Int(size.height))
    }

    static func uploadLogo(_ logo: PreparedLogo, displayName: String, sortOrder: Int) async throws -> BusinessLogo {
        let organizationID = try await WorkspaceContext.organizationID()
        let id = UUID()
        let path = "\(organizationID.uuidString.lowercased())/logos/\(id.uuidString.lowercased()).\(logo.fileExtension)"
        let name = String(displayName.trimmingCharacters(in: .whitespacesAndNewlines).prefix(60))
        let finalName = name.isEmpty ? "Logo" : name

        try await supabase.storage
            .from(bucket)
            .upload(path, data: logo.data, options: FileOptions(contentType: logo.mimeType, upsert: false))

        do {
            try await supabase
                .from("business_logos")
                .insert(BusinessLogoPayload(
                    id: id,
                    organization_id: organizationID,
                    storage_path: path,
                    display_name: finalName,
                    mime_type: logo.mimeType,
                    width: logo.width,
                    height: logo.height,
                    sort_order: sortOrder
                ))
                .execute()
        } catch {
            _ = try? await supabase.storage.from(bucket).remove(paths: [path])
            // The database enforces the 6-logo limit too (e.g. a logo added from
            // another device); show the friendly message instead of a generic one.
            let detail = String(describing: error)
            if detail.contains("up to 6 logos") {
                throw BrandingError.libraryFull
            }
            throw error
        }

        return BusinessLogo(
            id: id,
            displayName: finalName,
            storagePath: path,
            mimeType: logo.mimeType,
            width: logo.width,
            height: logo.height,
            sortOrder: sortOrder
        )
    }

    static func deleteLogo(_ logo: BusinessLogo) async throws {
        try await supabase
            .from("business_logos")
            .delete()
            .eq("id", value: logo.id.uuidString)
            .execute()
        // The row is gone, so the logo can no longer be selected. A leftover
        // object is harmless; the next delete attempt will not find the row.
        _ = try? await supabase.storage.from(bucket).remove(paths: [logo.storagePath])
    }

    static func renameLogo(_ logo: BusinessLogo, to name: String) async throws {
        try await supabase
            .from("business_logos")
            .update(BusinessLogoRenamePayload(display_name: name))
            .eq("id", value: logo.id.uuidString)
            .execute()
    }

    static func loadTheme() async throws -> (theme: DocumentTheme, isCustomized: Bool) {
        let organizationID = try await WorkspaceContext.organizationID()
        let rows: [DocumentThemeRow] = try await supabase
            .from("business_profiles")
            .select("document_theme")
            .eq("organization_id", value: organizationID.uuidString)
            .limit(1)
            .execute()
            .value
        guard let row = rows.first else { return (DocumentTheme(), false) }
        return (row.theme, row.isCustomized)
    }

    static func saveTheme(_ theme: DocumentTheme) async throws {
        let organizationID = try await WorkspaceContext.organizationID()
        let updated: [OrganizationIDRow] = try await supabase
            .from("business_profiles")
            .update(DocumentThemePatch(document_theme: theme.normalized))
            .eq("organization_id", value: organizationID.uuidString)
            .select("organization_id")
            .execute()
            .value
        if updated.isEmpty {
            throw BrandingError.businessProfileMissing
        }
    }
}

// MARK: - Shared store

/// The workspace's logo library and default document theme, shared by
/// Settings, the per-document style picker and the PDF renderer.
@Observable
@MainActor
final class BrandingStore {
    static let shared = BrandingStore()
    static let maxLogos = 6

    private(set) var logos: [BusinessLogo] = []
    private(set) var images: [UUID: UIImage] = [:]
    private(set) var defaultTheme = DocumentTheme()
    /// True once the workspace saved a document theme (non-empty JSON).
    private(set) var themeIsCustomized = false
    private(set) var hasLoaded = false
    private(set) var isLoading = false
    private(set) var isUploading = false
    private(set) var isSaving = false
    var errorMessage: String?

    @ObservationIgnored private var imageData: [UUID: Data] = [:]

    private init() {
        restoreCache()
    }

    var canAddLogo: Bool { logos.count < BrandingStore.maxLogos }

    /// A workspace that still only has the old single logo (no library rows
    /// and no saved theme, e.g. before the branding migration ran).
    var usesLegacyLogo: Bool { logos.isEmpty && !themeIsCustomized }

    func refreshIfNeeded() async {
        if !hasLoaded { await load() }
    }

    func load() async {
        guard !isLoading else { return }
        isLoading = true
        defer { isLoading = false }

        var failed = false
        do {
            let loaded = try await BrandingRepository.loadTheme()
            defaultTheme = loaded.theme
            themeIsCustomized = loaded.isCustomized
        } catch {
            failed = true
        }

        do {
            logos = try await BrandingRepository.listLogos()
        } catch {
            failed = true
        }

        for logo in logos where images[logo.id] == nil {
            if let data = try? await BrandingRepository.downloadLogo(logo), let image = UIImage(data: data) {
                images[logo.id] = image
                imageData[logo.id] = data
            }
        }
        let liveIDs = Set(logos.map(\.id))
        images = images.filter { liveIDs.contains($0.key) }
        imageData = imageData.filter { liveIDs.contains($0.key) }

        errorMessage = failed ? L("Branding couldn’t be refreshed. Showing your saved branding.") : nil
        hasLoaded = !failed
        persistCache()
    }

    func image(for id: UUID?) -> UIImage? {
        guard let id else { return nil }
        return images[id]
    }

    /// The logo a document with this theme shows, or nil. `fallback` is the
    /// caller's legacy logo (used when the selected image is not cached yet).
    func logoImage(for theme: DocumentTheme, fallback: UIImage? = nil) -> UIImage? {
        guard theme.show.logo else { return nil }
        if let id = theme.logoUUID {
            return images[id] ?? fallback ?? (logos.isEmpty ? BusinessProfile.shared.logoImage : nil)
        }
        guard usesLegacyLogo else { return nil }
        return fallback ?? BusinessProfile.shared.logoImage
    }

    @discardableResult
    func uploadLogo(_ rawData: Data, displayName: String = "Logo") async -> BusinessLogo? {
        guard canAddLogo else {
            errorMessage = BrandingError.libraryFull.errorDescription
            return nil
        }
        guard let prepared = BrandingRepository.prepareLogo(rawData) else {
            errorMessage = BrandingError.unreadableImage.errorDescription
            return nil
        }
        isUploading = true
        defer { isUploading = false }
        do {
            let sortOrder = (logos.map(\.sortOrder).max() ?? -1) + 1
            let logo = try await BrandingRepository.uploadLogo(prepared, displayName: displayName, sortOrder: sortOrder)
            logos.append(logo)
            if let image = UIImage(data: prepared.data) {
                images[logo.id] = image
                imageData[logo.id] = prepared.data
            }
            errorMessage = nil
            persistCache()
            return logo
        } catch {
            errorMessage = SafeErrorMessages.data(error, action: "logo upload")
            return nil
        }
    }

    @discardableResult
    func deleteLogo(_ logo: BusinessLogo) async -> Bool {
        do {
            try await BrandingRepository.deleteLogo(logo)
            logos.removeAll { $0.id == logo.id }
            images[logo.id] = nil
            imageData[logo.id] = nil
            if defaultTheme.logoUUID == logo.id {
                var theme = defaultTheme
                theme.setLogo(nil)
                defaultTheme = theme
                try? await BrandingRepository.saveTheme(theme)
            }
            errorMessage = nil
            persistCache()
            return true
        } catch {
            errorMessage = SafeErrorMessages.data(error, action: "logo deletion")
            return false
        }
    }

    @discardableResult
    func renameLogo(_ logo: BusinessLogo, to name: String) async -> Bool {
        let trimmed = String(name.trimmingCharacters(in: .whitespacesAndNewlines).prefix(60))
        guard !trimmed.isEmpty else { return false }
        do {
            try await BrandingRepository.renameLogo(logo, to: trimmed)
            if let index = logos.firstIndex(where: { $0.id == logo.id }) {
                logos[index].displayName = trimmed
            }
            errorMessage = nil
            persistCache()
            return true
        } catch {
            errorMessage = SafeErrorMessages.data(error, action: "logo rename")
            return false
        }
    }

    @discardableResult
    func saveDefaultTheme(_ theme: DocumentTheme) async -> Bool {
        guard !isSaving else { return false }
        isSaving = true
        defer { isSaving = false }
        let normalized = theme.normalized
        do {
            try await BrandingRepository.saveTheme(normalized)
            defaultTheme = normalized
            themeIsCustomized = true
            errorMessage = nil
            persistCache()
            return true
        } catch let error as BrandingError {
            errorMessage = error.errorDescription
            return false
        } catch {
            errorMessage = SafeErrorMessages.data(error, action: "branding save")
            return false
        }
    }

    /// Clears everything on sign-out, including the legacy single-logo cache.
    func reset() {
        logos = []
        images = [:]
        imageData = [:]
        defaultTheme = DocumentTheme()
        themeIsCustomized = false
        hasLoaded = false
        isLoading = false
        isUploading = false
        isSaving = false
        errorMessage = nil
        BusinessProfile.shared.setLogo(nil)
        try? FileManager.default.removeItem(at: BrandingStore.cacheDirectory)
    }

    // MARK: Local cache

    private struct CachedState: Codable {
        var logos: [BusinessLogo]
        var theme: DocumentTheme
        var themeIsCustomized: Bool
    }

    private static var cacheDirectory: URL {
        FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("Branding", isDirectory: true)
    }

    private static var stateURL: URL { cacheDirectory.appendingPathComponent("state.json") }

    private static func imageURL(for id: UUID) -> URL {
        cacheDirectory.appendingPathComponent("\(id.uuidString.lowercased()).logo")
    }

    private func restoreCache() {
        guard let data = try? Data(contentsOf: BrandingStore.stateURL),
              let state = try? JSONDecoder().decode(CachedState.self, from: data) else { return }
        logos = state.logos
        defaultTheme = state.theme
        themeIsCustomized = state.themeIsCustomized
        for logo in state.logos {
            if let data = try? Data(contentsOf: BrandingStore.imageURL(for: logo.id)),
               let image = UIImage(data: data) {
                images[logo.id] = image
                imageData[logo.id] = data
            }
        }
    }

    private func persistCache() {
        let directory = BrandingStore.cacheDirectory
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let state = CachedState(logos: logos, theme: defaultTheme, themeIsCustomized: themeIsCustomized)
        if let data = try? JSONEncoder().encode(state) {
            try? data.write(to: BrandingStore.stateURL, options: .atomic)
        }
        let liveNames = Set(logos.map { BrandingStore.imageURL(for: $0.id).lastPathComponent })
        for (id, data) in imageData {
            let url = BrandingStore.imageURL(for: id)
            if !FileManager.default.fileExists(atPath: url.path) {
                try? data.write(to: url, options: .atomic)
            }
        }
        if let files = try? FileManager.default.contentsOfDirectory(atPath: directory.path) {
            for file in files where file.hasSuffix(".logo") && !liveNames.contains(file) {
                try? FileManager.default.removeItem(at: directory.appendingPathComponent(file))
            }
        }
    }
}
