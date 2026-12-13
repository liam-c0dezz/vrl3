//
//  DocumentTheme.swift
//  Construction Estimate
//
//  DocumentTheme v1: the shared branding contract for estimate and invoice
//  documents (iOS PDFs, the client portal and the web dashboard).
//  The canonical values live in `design-tokens/document-theme.json`; this file
//  mirrors them exactly. JSON keys are camelCase everywhere.
//
//  Normalization rule (same on every platform): an unknown or invalid field
//  falls back to its default, a missing `show` key is true, and decoding never
//  throws.
//

import Foundation
import SwiftUI
import UIKit

// MARK: - Option enums

nonisolated enum DocumentTemplate: String, Codable, CaseIterable, Identifiable, Sendable {
    /// The current EasyBid look: filled header band and table head.
    case classic
    /// Left brand bar, large total, tinted cards.
    case modern
    /// Hairline rules, no fills.
    case minimal

    var id: String { rawValue }

    var title: String {
        switch self {
        case .classic: return L("Classic")
        case .modern: return L("Modern")
        case .minimal: return L("Minimal")
        }
    }

    /// Corner radius for cards and fills, in points.
    var radius: CGFloat {
        switch self {
        case .classic: return 5
        case .modern: return 10
        case .minimal: return 0
        }
    }
}

nonisolated enum DocumentFont: String, Codable, CaseIterable, Identifiable, Sendable {
    /// SF Pro / -apple-system
    case system
    /// SF Rounded / ui-rounded
    case rounded
    /// New York / ui-serif, Georgia
    case serif

    var id: String { rawValue }

    var title: String {
        switch self {
        case .system: return L("System")
        case .rounded: return L("Rounded")
        case .serif: return L("Serif")
        }
    }

    var fontDesign: Font.Design {
        switch self {
        case .system: return .default
        case .rounded: return .rounded
        case .serif: return .serif
        }
    }

    var descriptorDesign: UIFontDescriptor.SystemDesign {
        switch self {
        case .system: return .default
        case .rounded: return .rounded
        case .serif: return .serif
        }
    }
}

nonisolated enum DocumentDensity: String, Codable, CaseIterable, Identifiable, Sendable {
    case comfortable
    case compact

    var id: String { rawValue }

    var title: String {
        switch self {
        case .comfortable: return L("Comfortable")
        case .compact: return L("Compact")
        }
    }

    /// Spacing scale applied to vertical gaps and padding.
    var spacingScale: CGFloat {
        switch self {
        case .comfortable: return 1.0
        case .compact: return 0.82
        }
    }
}

nonisolated enum DocumentLogoSize: String, Codable, CaseIterable, Identifiable, Sendable {
    case small
    case medium
    case large

    var id: String { rawValue }

    var title: String {
        switch self {
        case .small: return L("Small")
        case .medium: return L("Medium")
        case .large: return L("Large")
        }
    }

    /// Logo height in points (PDF) and px (web).
    var height: CGFloat {
        switch self {
        case .small: return 36
        case .medium: return 52
        case .large: return 72
        }
    }
}

// MARK: - Show toggles

nonisolated struct DocumentThemeShow: Codable, Equatable, Hashable, Sendable {
    var logo = true
    var businessContact = true
    var paymentTerms = true
    var notes = true
    var footer = true

    init(
        logo: Bool = true,
        businessContact: Bool = true,
        paymentTerms: Bool = true,
        notes: Bool = true,
        footer: Bool = true
    ) {
        self.logo = logo
        self.businessContact = businessContact
        self.paymentTerms = paymentTerms
        self.notes = notes
        self.footer = footer
    }

    private enum CodingKeys: String, CodingKey {
        case logo, businessContact, paymentTerms, notes, footer
    }

    init(from decoder: Decoder) throws {
        self.init()
        guard let container = try? decoder.container(keyedBy: CodingKeys.self) else { return }
        func flag(_ key: CodingKeys) -> Bool {
            ((try? container.decodeIfPresent(Bool.self, forKey: key)) ?? nil) ?? true
        }
        logo = flag(.logo)
        businessContact = flag(.businessContact)
        paymentTerms = flag(.paymentTerms)
        notes = flag(.notes)
        footer = flag(.footer)
    }
}

// MARK: - Presets

nonisolated struct DocumentThemePreset: Identifiable, Equatable, Sendable {
    let id: String
    let name: String
    let brandColor: String
    let accentColor: String

    var localizedName: String { L(name) }
}

// MARK: - Theme

nonisolated struct DocumentTheme: Codable, Equatable, Hashable, Sendable {
    static let currentVersion = 1
    static let defaultBrandColor = "#1D5297"
    static let defaultAccentColor = "#347FE5"
    static let footerTextLimit = 200

    static let presets: [DocumentThemePreset] = [
        DocumentThemePreset(id: "easybid", name: "EasyBid Blue", brandColor: "#1D5297", accentColor: "#347FE5"),
        DocumentThemePreset(id: "navy", name: "Navy", brandColor: "#0B2E5A", accentColor: "#347FE5"),
        DocumentThemePreset(id: "forest", name: "Forest", brandColor: "#287052", accentColor: "#3FA374"),
        DocumentThemePreset(id: "graphite", name: "Graphite", brandColor: "#202124", accentColor: "#60646C"),
        DocumentThemePreset(id: "terracotta", name: "Terracotta", brandColor: "#B4532A", accentColor: "#E08A4F"),
        DocumentThemePreset(id: "plum", name: "Plum", brandColor: "#5B3A8E", accentColor: "#8E6CC9"),
        DocumentThemePreset(id: "teal", name: "Teal", brandColor: "#0F6E6E", accentColor: "#2BA3A3"),
        DocumentThemePreset(id: "slate", name: "Slate", brandColor: "#60646C", accentColor: "#8A8D94"),
    ]

    /// Old `appearance.accent` values (estimates only) mapped to a brand color.
    /// The accent color stays at its default.
    static let legacyAccentBrandColors: [String: String] = [
        "blue": "#285C9B",
        "black": "#202124",
        "gray": "#60646C",
        "green": "#287052",
    ]

    var version = DocumentTheme.currentVersion
    var template: DocumentTemplate = .classic
    var brandColor = DocumentTheme.defaultBrandColor
    var accentColor = DocumentTheme.defaultAccentColor
    var font: DocumentFont = .system
    var density: DocumentDensity = .comfortable
    /// Lowercased uuid of a `business_logos` row; nil means no logo.
    var logoId: String? = nil
    var logoSize: DocumentLogoSize = .medium
    var show = DocumentThemeShow()
    var footerText = ""

    init(
        template: DocumentTemplate = .classic,
        brandColor: String = DocumentTheme.defaultBrandColor,
        accentColor: String = DocumentTheme.defaultAccentColor,
        font: DocumentFont = .system,
        density: DocumentDensity = .comfortable,
        logoId: String? = nil,
        logoSize: DocumentLogoSize = .medium,
        show: DocumentThemeShow = DocumentThemeShow(),
        footerText: String = ""
    ) {
        self.template = template
        self.brandColor = DocumentTheme.normalizedHex(brandColor) ?? DocumentTheme.defaultBrandColor
        self.accentColor = DocumentTheme.normalizedHex(accentColor) ?? DocumentTheme.defaultAccentColor
        self.font = font
        self.density = density
        self.logoId = DocumentTheme.normalizedLogoID(logoId)
        self.logoSize = logoSize
        self.show = show
        self.footerText = DocumentTheme.normalizedFooter(footerText)
    }

    private enum CodingKeys: String, CodingKey {
        case version, template, brandColor, accentColor, font, density
        case logoId, logoSize, show, footerText
    }

    init(from decoder: Decoder) throws {
        self.init()
        // A theme that is not a JSON object (or is null) normalizes to the defaults.
        guard let container = try? decoder.container(keyedBy: CodingKeys.self) else { return }

        func string(_ key: CodingKeys) -> String? {
            (try? container.decodeIfPresent(String.self, forKey: key)) ?? nil
        }

        template = string(.template).flatMap(DocumentTemplate.init(rawValue:)) ?? .classic
        brandColor = DocumentTheme.normalizedHex(string(.brandColor)) ?? DocumentTheme.defaultBrandColor
        accentColor = DocumentTheme.normalizedHex(string(.accentColor)) ?? DocumentTheme.defaultAccentColor
        font = string(.font).flatMap(DocumentFont.init(rawValue:)) ?? .system
        density = string(.density).flatMap(DocumentDensity.init(rawValue:)) ?? .comfortable
        logoId = DocumentTheme.normalizedLogoID(string(.logoId))
        logoSize = string(.logoSize).flatMap(DocumentLogoSize.init(rawValue:)) ?? .medium
        show = ((try? container.decodeIfPresent(DocumentThemeShow.self, forKey: .show)) ?? nil) ?? DocumentThemeShow()
        footerText = DocumentTheme.normalizedFooter(string(.footerText) ?? "")
        version = DocumentTheme.currentVersion
    }

    func encode(to encoder: Encoder) throws {
        let theme = normalized
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(DocumentTheme.currentVersion, forKey: .version)
        try container.encode(theme.template, forKey: .template)
        try container.encode(theme.brandColor, forKey: .brandColor)
        try container.encode(theme.accentColor, forKey: .accentColor)
        try container.encode(theme.font, forKey: .font)
        try container.encode(theme.density, forKey: .density)
        if let logoId = theme.logoId {
            try container.encode(logoId, forKey: .logoId)
        } else {
            try container.encodeNil(forKey: .logoId)
        }
        try container.encode(theme.logoSize, forKey: .logoSize)
        try container.encode(theme.show, forKey: .show)
        try container.encode(theme.footerText, forKey: .footerText)
    }

    /// The same theme with every field forced into its allowed range
    /// (uppercase hex, valid uuid, footer at most 200 characters).
    var normalized: DocumentTheme {
        var copy = self
        copy.version = DocumentTheme.currentVersion
        copy.brandColor = DocumentTheme.normalizedHex(brandColor) ?? DocumentTheme.defaultBrandColor
        copy.accentColor = DocumentTheme.normalizedHex(accentColor) ?? DocumentTheme.defaultAccentColor
        copy.logoId = DocumentTheme.normalizedLogoID(logoId)
        copy.footerText = DocumentTheme.normalizedFooter(footerText)
        return copy
    }

    // MARK: Logo

    var logoUUID: UUID? { logoId.flatMap(UUID.init(uuidString:)) }

    mutating func setLogo(_ id: UUID?) {
        logoId = id?.uuidString.lowercased()
    }

    // MARK: Presets

    /// The preset whose brand and accent both match, if any.
    var matchingPreset: DocumentThemePreset? {
        DocumentTheme.presets.first {
            $0.brandColor == normalized.brandColor && $0.accentColor == normalized.accentColor
        }
    }

    mutating func apply(_ preset: DocumentThemePreset) {
        brandColor = preset.brandColor
        accentColor = preset.accentColor
    }

    /// A default theme whose brand color comes from an old 4-color accent.
    static func legacy(accent: String, base: DocumentTheme = DocumentTheme()) -> DocumentTheme {
        var theme = base
        if let hex = legacyAccentBrandColors[accent.lowercased()] {
            theme.brandColor = hex
        }
        return theme
    }

    // MARK: Normalization helpers

    /// `#RRGGBB`, uppercased; nil when the value does not match `^#[0-9A-Fa-f]{6}$`.
    static func normalizedHex(_ value: String?) -> String? {
        guard let value else { return nil }
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        guard trimmed.count == 7, trimmed.hasPrefix("#") else { return nil }
        let digits = trimmed.dropFirst()
        guard digits.allSatisfy({ "0123456789ABCDEF".contains($0) }) else { return nil }
        return trimmed
    }

    static func normalizedLogoID(_ value: String?) -> String? {
        guard let value, let uuid = UUID(uuidString: value.trimmingCharacters(in: .whitespaces)) else { return nil }
        return uuid.uuidString.lowercased()
    }

    static func normalizedFooter(_ value: String) -> String {
        truncated(value, toCharacters: footerTextLimit)
    }

    /// Truncates to `limit` Unicode scalars, which is how Postgres
    /// `char_length` and the web (`Array.from`) count characters.
    static func truncated(_ value: String, toCharacters limit: Int) -> String {
        guard value.unicodeScalars.count > limit else { return value }
        var scalars = String.UnicodeScalarView()
        scalars.append(contentsOf: value.unicodeScalars.prefix(limit))
        return String(scalars)
    }

    static func hex(from color: UIColor) -> String {
        var red: CGFloat = 0, green: CGFloat = 0, blue: CGFloat = 0, alpha: CGFloat = 0
        let resolved = color.resolvedColor(with: UITraitCollection(userInterfaceStyle: .light))
        guard resolved.getRed(&red, green: &green, blue: &blue, alpha: &alpha) else {
            return defaultBrandColor
        }
        func channel(_ value: CGFloat) -> Int { Int((min(max(value, 0), 1) * 255).rounded()) }
        return String(format: "#%02X%02X%02X", channel(red), channel(green), channel(blue))
    }

    // MARK: Derived tokens (computed, never stored)

    var brandUIColor: UIColor { UIColor(hex: brandColor) ?? UIColor(hex: DocumentTheme.defaultBrandColor)! }
    var accentUIColor: UIColor { UIColor(hex: accentColor) ?? UIColor(hex: DocumentTheme.defaultAccentColor)! }

    /// Text drawn on a brand fill: white when WCAG contrast(white, brand) >= 4.5,
    /// otherwise near-black #17171A.
    var brandInkHex: String {
        DocumentTheme.contrastRatio(between: "#FFFFFF", and: brandColor) >= 4.5 ? "#FFFFFF" : "#17171A"
    }

    var brandInkUIColor: UIColor { UIColor(hex: brandInkHex) ?? .white }

    /// Brand at 8% alpha over white (opaque).
    var brandTintUIColor: UIColor { DocumentTheme.blend(brandUIColor, alpha: 0.08) }
    /// Brand at 24% alpha over white (opaque).
    var brandLineUIColor: UIColor { DocumentTheme.blend(brandUIColor, alpha: 0.24) }

    var brand: Color { Color(uiColor: brandUIColor) }
    var accent: Color { Color(uiColor: accentUIColor) }
    var brandInk: Color { Color(uiColor: brandInkUIColor) }
    var brandTint: Color { Color(uiColor: brandTintUIColor) }
    var brandLine: Color { Color(uiColor: brandLineUIColor) }

    var radius: CGFloat { template.radius }
    var spacing: CGFloat { density.spacingScale }
    var logoHeight: CGFloat { logoSize.height }

    /// A UIFont in the theme's family (used by the PDF renderer).
    func uiFont(size: CGFloat, weight: UIFont.Weight = .regular) -> UIFont {
        let base = UIFont.systemFont(ofSize: size, weight: weight)
        guard font != .system,
              let descriptor = base.fontDescriptor.withDesign(font.descriptorDesign) else {
            return base
        }
        return UIFont(descriptor: descriptor, size: size)
    }

    /// A SwiftUI font in the theme's family (used by live previews).
    func font(size: CGFloat, weight: Font.Weight = .regular) -> Font {
        .system(size: size, weight: weight, design: font.fontDesign)
    }

    // MARK: Contrast math (WCAG 2.x)

    static func relativeLuminance(of hex: String) -> Double {
        guard let normalized = normalizedHex(hex),
              let value = UInt32(normalized.dropFirst(), radix: 16) else { return 0 }
        func linear(_ channel: UInt32) -> Double {
            let c = Double(channel) / 255
            return c <= 0.03928 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4)
        }
        let r = linear((value >> 16) & 0xFF)
        let g = linear((value >> 8) & 0xFF)
        let b = linear(value & 0xFF)
        return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }

    static func contrastRatio(between first: String, and second: String) -> Double {
        let a = relativeLuminance(of: first)
        let b = relativeLuminance(of: second)
        return (max(a, b) + 0.05) / (min(a, b) + 0.05)
    }

    private static func blend(_ color: UIColor, alpha: CGFloat) -> UIColor {
        var red: CGFloat = 0, green: CGFloat = 0, blue: CGFloat = 0, a: CGFloat = 0
        guard color.getRed(&red, green: &green, blue: &blue, alpha: &a) else { return .white }
        return UIColor(
            red: red * alpha + (1 - alpha),
            green: green * alpha + (1 - alpha),
            blue: blue * alpha + (1 - alpha),
            alpha: 1
        )
    }
}

// MARK: - UIColor hex helper

extension UIColor {
    /// `#RRGGBB` (case-insensitive) to an sRGB color; nil for anything else.
    nonisolated convenience init?(hex: String) {
        guard let normalized = DocumentTheme.normalizedHex(hex),
              let value = UInt32(normalized.dropFirst(), radix: 16) else { return nil }
        self.init(
            red: CGFloat((value >> 16) & 0xFF) / 255,
            green: CGFloat((value >> 8) & 0xFF) / 255,
            blue: CGFloat(value & 0xFF) / 255,
            alpha: 1
        )
    }
}
