//
//  DocumentThemePicker.swift
//  Construction Estimate
//
//  Per-document styling (estimates and invoices) plus the building blocks the
//  Branding studio shares: live document preview, logo library row, color
//  swatches and template cards.
//
//  Motion: selections ease in 160–220 ms, previews cross-fade in 240 ms, no
//  bounce. With Reduce Motion, movement is removed and only fades remain.
//

import PhotosUI
import SwiftUI
import UIKit

// MARK: - Motion

enum ThemeMotion {
    /// Selection rings, chips and cards.
    static func selection(_ reduceMotion: Bool) -> Animation? {
        reduceMotion ? nil : .timingCurve(0.2, 0.8, 0.2, 1, duration: 0.2)
    }

    /// Preview color and layout changes. Opacity-only fades stay on with
    /// Reduce Motion.
    static func crossFade(_ reduceMotion: Bool) -> Animation {
        reduceMotion ? .easeInOut(duration: 0.2) : .timingCurve(0.2, 0.8, 0.2, 1, duration: 0.24)
    }

    /// Template switch: fade plus a 4 pt rise (fade only with Reduce Motion).
    static func templateTransition(_ reduceMotion: Bool) -> AnyTransition {
        reduceMotion ? .opacity : .opacity.combined(with: .offset(y: 4))
    }
}

// MARK: - Per-document picker

/// Styles one estimate or invoice. Starts from the business default and keeps
/// a frozen copy of the theme in the document's appearance.
struct DocumentThemePicker: View {
    @Binding var appearance: DocumentAppearance
    var kind: DocumentPreviewKind = .estimate

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var branding = BrandingStore.shared
    @State private var settings = BusinessSettingsStore.shared

    private var theme: Binding<DocumentTheme> {
        Binding(
            get: { appearance.resolvedTheme(businessDefault: branding.defaultTheme) },
            set: { appearance.theme = $0.normalized }
        )
    }

    private var usesBusinessDefault: Bool {
        theme.wrappedValue == branding.defaultTheme.normalized
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            DocumentThemePreview(
                theme: theme.wrappedValue,
                kind: kind,
                logo: branding.logoImage(for: theme.wrappedValue),
                businessName: previewBusinessName,
                contactLine: previewContactLine
            )
            .frame(height: 230)

            pickerSection(L("Logo")) {
                LogoLibraryRow(theme: theme, allowsManaging: false)
            }

            pickerSection(L("Brand color")) {
                ThemeSwatchRow(theme: theme)
            }

            pickerSection(L("Layout")) {
                Picker(L("Layout"), selection: theme.template) {
                    ForEach(DocumentTemplate.allCases) { Text($0.title).tag($0) }
                }
                .pickerStyle(.segmented)
            }

            pickerSection(L("Font")) {
                Picker(L("Font"), selection: theme.font) {
                    ForEach(DocumentFont.allCases) { Text($0.title).tag($0) }
                }
                .pickerStyle(.segmented)
            }

            Button {
                AppHaptics.tap()
                withAnimation(ThemeMotion.selection(reduceMotion)) {
                    appearance.theme = branding.defaultTheme.normalized
                }
            } label: {
                Label(L("Use business default"), systemImage: "arrow.uturn.backward")
                    .font(.system(size: 15, weight: .semibold))
                    .frame(maxWidth: .infinity)
                    .frame(height: 46)
            }
            .buttonStyle(.bordered)
            .tint(AppBrand.accent)
            .disabled(usesBusinessDefault)
            .accessibilityHint(L("Resets this document to your Branding settings."))

            Text(L("Change logos, colors and other defaults in Settings > Branding."))
                .font(.system(size: 12))
                .foregroundStyle(AppGray.secondary)
        }
        .task { await branding.refreshIfNeeded() }
    }

    private var previewBusinessName: String {
        let name = appearance.businessName.trimmingCharacters(in: .whitespacesAndNewlines)
        return name.isEmpty ? settings.profile.businessName : name
    }

    private var previewContactLine: String {
        let profile = settings.profile
        return [profile.phone, profile.email]
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
            .joined(separator: " · ")
    }

    private func pickerSection<Content: View>(_ title: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(title)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(AppGray.secondary)
            content()
        }
    }
}

/// The picker in its own sheet, with a Done button.
struct DocumentThemePickerSheet: View {
    @Binding var appearance: DocumentAppearance
    var kind: DocumentPreviewKind = .estimate
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                DocumentThemePicker(appearance: $appearance, kind: kind)
                    .padding(20)
            }
            .background(AppGray.bgPale.ignoresSafeArea())
            .navigationTitle(L("Document style"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button(L("Done")) { dismiss() }
                }
            }
        }
    }
}

/// A one-line summary that opens the full picker: used in the send sheet and
/// on the invoice screen.
struct DocumentStyleRow: View {
    let theme: DocumentTheme
    let action: () -> Void

    var body: some View {
        Button {
            AppHaptics.tap()
            action()
        } label: {
            HStack(spacing: 12) {
                ZStack(alignment: .bottomTrailing) {
                    Circle().fill(theme.brand).frame(width: 30, height: 30)
                    Circle().fill(theme.accent)
                        .frame(width: 12, height: 12)
                        .overlay(Circle().strokeBorder(Color.white, lineWidth: 1.5))
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text(L("Style"))
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(AppGray.ink)
                    Text(summary)
                        .font(.system(size: 12))
                        .foregroundStyle(AppGray.secondary)
                        .lineLimit(1)
                }
                Spacer()
                Image(systemName: "chevron.right")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(AppGray.secondary)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
            .background(Color.white)
            .clipShape(RoundedRectangle(cornerRadius: 14))
            .shadow(color: .black.opacity(0.048), radius: 6.4, x: 0, y: 1.6)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(L("Style"))
        .accessibilityValue(summary)
        .accessibilityHint(L("Choose the logo, colors and layout for this document."))
        .accessibilityAddTraits(.isButton)
    }

    private var summary: String {
        let color = theme.matchingPreset?.localizedName ?? L("Custom color")
        return "\(theme.template.title) · \(color) · \(theme.font.title)"
    }
}

// MARK: - Swatches

/// Preset swatches (brand + accent) with a sliding selection ring and a
/// custom ColorPicker for the brand color.
struct ThemeSwatchRow: View {
    @Binding var theme: DocumentTheme
    var showsCustom = true

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Namespace private var ring

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 12) {
                ForEach(DocumentTheme.presets) { preset in
                    let selected = theme.matchingPreset?.id == preset.id
                    Button {
                        AppHaptics.tap()
                        withAnimation(ThemeMotion.selection(reduceMotion)) { theme.apply(preset) }
                    } label: {
                        swatch(brand: preset.brandColor, accent: preset.accentColor, selected: selected)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(preset.localizedName)
                    .accessibilityAddTraits(selected ? .isSelected : [])
                }
                if showsCustom {
                    ColorPicker(selection: colorBinding(\.brandColor), supportsOpacity: false) {
                        EmptyView()
                    }
                    .labelsHidden()
                    .frame(width: 40, height: 40)
                    .overlay {
                        if theme.matchingPreset == nil {
                            Circle().strokeBorder(AppGray.ink, lineWidth: 2).frame(width: 40, height: 40)
                                .matchedGeometryEffect(id: "ring", in: ring)
                                .allowsHitTesting(false)
                        }
                    }
                    .accessibilityLabel(L("Custom brand color"))
                }
            }
            .padding(.vertical, 4)
            .padding(.horizontal, 2)
        }
    }

    private func swatch(brand: String, accent: String, selected: Bool) -> some View {
        ZStack(alignment: .bottomTrailing) {
            Circle().fill(Color(uiColor: UIColor(hex: brand) ?? .black)).frame(width: 32, height: 32)
            Circle().fill(Color(uiColor: UIColor(hex: accent) ?? .black))
                .frame(width: 13, height: 13)
                .overlay(Circle().strokeBorder(Color.white, lineWidth: 1.5))
        }
        .frame(width: 40, height: 40)
        .overlay {
            if selected {
                Circle().strokeBorder(AppGray.ink, lineWidth: 2)
                    .matchedGeometryEffect(id: "ring", in: ring)
            }
        }
        .contentShape(Circle())
    }

    private func colorBinding(_ keyPath: WritableKeyPath<DocumentTheme, String>) -> Binding<Color> {
        Binding(
            get: { Color(uiColor: UIColor(hex: theme[keyPath: keyPath]) ?? .black) },
            set: { theme[keyPath: keyPath] = DocumentTheme.hex(from: UIColor($0)) }
        )
    }
}

/// Accent choices: the preset accents plus a custom ColorPicker.
struct AccentSwatchRow: View {
    @Binding var theme: DocumentTheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Namespace private var ring

    private var accents: [String] {
        var seen = Set<String>()
        return DocumentTheme.presets.map(\.accentColor).filter { seen.insert($0).inserted }
    }

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 12) {
                ForEach(accents, id: \.self) { hex in
                    let selected = theme.accentColor == hex
                    Button {
                        AppHaptics.tap()
                        withAnimation(ThemeMotion.selection(reduceMotion)) { theme.accentColor = hex }
                    } label: {
                        Circle().fill(Color(uiColor: UIColor(hex: hex) ?? .black))
                            .frame(width: 28, height: 28)
                            .frame(width: 40, height: 40)
                            .overlay {
                                if selected {
                                    Circle().strokeBorder(AppGray.ink, lineWidth: 2)
                                        .matchedGeometryEffect(id: "ring", in: ring)
                                }
                            }
                            .contentShape(Circle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(L("Accent %@", hex))
                    .accessibilityAddTraits(selected ? .isSelected : [])
                }
                ColorPicker(
                    selection: Binding(
                        get: { theme.accent },
                        set: { theme.accentColor = DocumentTheme.hex(from: UIColor($0)) }
                    ),
                    supportsOpacity: false
                ) { EmptyView() }
                .labelsHidden()
                .frame(width: 40, height: 40)
                .accessibilityLabel(L("Custom accent color"))
            }
            .padding(.vertical, 4)
            .padding(.horizontal, 2)
        }
    }
}

// MARK: - Logo library row

/// "No logo", every library logo, and (when managing) an add tile. Tapping a
/// logo selects it for the theme; long-press offers rename and delete.
struct LogoLibraryRow: View {
    @Binding var theme: DocumentTheme
    var allowsManaging = true

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var store = BrandingStore.shared
    @State private var pickerItem: PhotosPickerItem?
    @State private var pendingDelete: BusinessLogo?
    @State private var renaming: BusinessLogo?
    @State private var renameText = ""

    private var selectedID: UUID? { theme.show.logo ? theme.logoUUID : nil }
    private var showsLegacyLogo: Bool {
        store.usesLegacyLogo && BusinessProfile.shared.logoImage != nil
    }

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 12) {
                noLogoTile

                if showsLegacyLogo, let legacy = BusinessProfile.shared.logoImage {
                    tile(image: legacy, title: L("Current logo"), selected: theme.show.logo && theme.logoId == nil) {
                        select(nil, show: true)
                    }
                }

                ForEach(store.logos) { logo in
                    tile(image: store.images[logo.id], title: logo.displayName, selected: selectedID == logo.id) {
                        select(logo.id, show: true)
                    }
                    .contextMenu {
                        if allowsManaging {
                            Button {
                                renameText = logo.displayName
                                renaming = logo
                            } label: { Label(L("Rename"), systemImage: "pencil") }
                            Button(role: .destructive) {
                                pendingDelete = logo
                            } label: { Label(L("Delete"), systemImage: "trash") }
                        }
                    }
                }

                if allowsManaging && store.canAddLogo {
                    PhotosPicker(selection: $pickerItem, matching: .images) {
                        VStack(spacing: 6) {
                            ZStack {
                                RoundedRectangle(cornerRadius: 14)
                                    .strokeBorder(AppGray.border, style: StrokeStyle(lineWidth: 1.5, dash: [5, 4]))
                                if store.isUploading {
                                    ProgressView()
                                } else {
                                    Image(systemName: "plus")
                                        .font(.system(size: 20, weight: .semibold))
                                        .foregroundStyle(AppGray.ink)
                                }
                            }
                            .frame(width: 76, height: 76)
                            Text(L("Add logo"))
                                .font(.system(size: 12, weight: .medium))
                                .foregroundStyle(AppGray.secondary)
                        }
                    }
                    .buttonStyle(.plain)
                    .disabled(store.isUploading)
                    .accessibilityLabel(L("Add logo"))
                    .accessibilityHint(L("Choose a PNG or JPEG from your photos."))
                }
            }
            .padding(.vertical, 4)
            .padding(.horizontal, 2)
        }
        .onChange(of: pickerItem) { _, item in
            guard let item else { return }
            Task {
                defer { pickerItem = nil }
                guard let data = try? await item.loadTransferable(type: Data.self) else { return }
                if let logo = await store.uploadLogo(data, displayName: L("Logo %@", "\(store.logos.count + 1)")) {
                    select(logo.id, show: true)
                }
            }
        }
        .confirmationDialog(
            L("Delete logo?"),
            isPresented: Binding(get: { pendingDelete != nil }, set: { if !$0 { pendingDelete = nil } }),
            titleVisibility: .visible,
            presenting: pendingDelete
        ) { logo in
            Button(L("Delete"), role: .destructive) {
                Task {
                    if await store.deleteLogo(logo), theme.logoUUID == logo.id {
                        select(nil, show: false)
                    }
                }
            }
            Button(L("Cancel"), role: .cancel) {}
        } message: { _ in
            Text(L("Documents that use this logo will show no logo."))
        }
        .alert(
            L("Rename logo"),
            isPresented: Binding(get: { renaming != nil }, set: { if !$0 { renaming = nil } })
        ) {
            TextField(L("Logo name"), text: $renameText)
            Button(L("Save")) {
                if let logo = renaming {
                    let name = renameText
                    Task { await store.renameLogo(logo, to: name) }
                }
                renaming = nil
            }
            Button(L("Cancel"), role: .cancel) { renaming = nil }
        }
    }

    private var noLogoTile: some View {
        let selected = !theme.show.logo
        return Button {
            select(nil, show: false)
        } label: {
            VStack(spacing: 6) {
                ZStack {
                    RoundedRectangle(cornerRadius: 14).fill(AppGray.pill)
                    Image(systemName: "nosign")
                        .font(.system(size: 20, weight: .medium))
                        .foregroundStyle(AppGray.secondary)
                }
                .frame(width: 76, height: 76)
                .overlay(selectionRing(selected))
                Text(L("No logo"))
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(selected ? AppGray.ink : AppGray.secondary)
            }
        }
        .buttonStyle(.plain)
        .accessibilityLabel(L("No logo"))
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    private func tile(image: UIImage?, title: String, selected: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            VStack(spacing: 6) {
                ZStack {
                    // A light checkerboard-free backdrop keeps transparent PNGs readable.
                    RoundedRectangle(cornerRadius: 14).fill(Color.white)
                    if let image {
                        Image(uiImage: image)
                            .resizable()
                            .scaledToFit()
                            .padding(10)
                    } else {
                        ProgressView()
                    }
                }
                .frame(width: 76, height: 76)
                .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(AppGray.border.opacity(0.7), lineWidth: 1))
                .overlay(selectionRing(selected))
                Text(title)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(selected ? AppGray.ink : AppGray.secondary)
                    .lineLimit(1)
                    .frame(maxWidth: 80)
            }
        }
        .buttonStyle(.plain)
        .accessibilityLabel(title)
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityHint(allowsManaging ? L("Touch and hold to rename or delete.") : "")
    }

    private func selectionRing(_ selected: Bool) -> some View {
        RoundedRectangle(cornerRadius: 16)
            .strokeBorder(AppBrand.accent, lineWidth: 2.5)
            .padding(-3)
            .opacity(selected ? 1 : 0)
            .scaleEffect(selected || reduceMotion ? 1 : 0.96)
            .animation(ThemeMotion.selection(reduceMotion), value: selected)
    }

    private func select(_ id: UUID?, show: Bool) {
        AppHaptics.tap()
        withAnimation(ThemeMotion.selection(reduceMotion)) {
            theme.setLogo(id)
            theme.show.logo = show
        }
    }
}

// MARK: - Template cards

/// Three cards with a tiny drawing of each layout.
struct TemplateCardRow: View {
    @Binding var theme: DocumentTheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        HStack(spacing: 10) {
            ForEach(DocumentTemplate.allCases) { template in
                let selected = theme.template == template
                Button {
                    AppHaptics.tap()
                    withAnimation(ThemeMotion.selection(reduceMotion)) { theme.template = template }
                } label: {
                    VStack(spacing: 8) {
                        TemplateThumbnail(template: template, brand: theme.brand, tint: theme.brandTint)
                            .frame(height: 74)
                        Text(template.title)
                            .font(.system(size: 13, weight: selected ? .semibold : .medium))
                            .foregroundStyle(selected ? AppGray.ink : AppGray.secondary)
                    }
                    .padding(10)
                    .frame(maxWidth: .infinity)
                    .background(Color.white)
                    .clipShape(RoundedRectangle(cornerRadius: 14))
                    .overlay(
                        RoundedRectangle(cornerRadius: 14)
                            .strokeBorder(selected ? AppBrand.accent : AppGray.border.opacity(0.7), lineWidth: selected ? 2 : 1)
                    )
                    .scaleEffect(selected || reduceMotion ? 1 : 0.98)
                    .animation(ThemeMotion.selection(reduceMotion), value: selected)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(template.title)
                .accessibilityAddTraits(selected ? .isSelected : [])
            }
        }
    }
}

private struct TemplateThumbnail: View {
    let template: DocumentTemplate
    let brand: Color
    let tint: Color

    var body: some View {
        HStack(spacing: 0) {
            if template == .modern {
                Rectangle().fill(brand).frame(width: 3)
            }
            VStack(alignment: .leading, spacing: 5) {
                switch template {
                case .classic:
                    Rectangle().fill(brand).frame(height: 9)
                    line(0.8)
                    line(0.6)
                    Rectangle().fill(Color(white: 0.93)).frame(height: 8)
                    line(0.7)
                case .modern:
                    RoundedRectangle(cornerRadius: 3).fill(brand).frame(width: 34, height: 9)
                    line(0.6)
                    RoundedRectangle(cornerRadius: 3).fill(tint).frame(height: 14)
                    line(0.5)
                case .minimal:
                    line(0.5)
                    Rectangle().fill(brand).frame(height: 1)
                    line(0.8)
                    line(0.6)
                    Rectangle().fill(Color(white: 0.85)).frame(height: 0.5)
                    line(0.4)
                }
                Spacer(minLength: 0)
            }
            .padding(6)
        }
        .frame(maxWidth: .infinity)
        .background(Color.white)
        .clipShape(RoundedRectangle(cornerRadius: 4))
        .overlay(RoundedRectangle(cornerRadius: 4).strokeBorder(AppGray.border.opacity(0.6), lineWidth: 0.5))
        .accessibilityHidden(true)
    }

    private func line(_ fraction: CGFloat) -> some View {
        GeometryReader { geometry in
            Capsule().fill(Color(white: 0.86)).frame(width: geometry.size.width * fraction, height: 3)
        }
        .frame(height: 3)
    }
}

// MARK: - Live preview

enum DocumentPreviewKind: String, CaseIterable, Identifiable {
    case invoice
    case estimate

    var id: String { rawValue }
    var title: String { self == .invoice ? L("Invoice") : L("Estimate") }
}

/// A SwiftUI miniature of the PDF that reacts to every theme change.
struct DocumentThemePreview: View {
    let theme: DocumentTheme
    let kind: DocumentPreviewKind
    var logo: UIImage?
    var businessName: String = ""
    var contactLine: String = ""

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var s: CGFloat { theme.spacing }

    var body: some View {
        HStack(spacing: 0) {
            if theme.template == .modern {
                Rectangle().fill(theme.brand).frame(width: 4)
            }
            VStack(alignment: .leading, spacing: 9 * s) {
                letterhead
                Group {
                    if kind == .invoice { invoiceBody } else { estimateBody }
                }
                .id(theme.template)
                .transition(ThemeMotion.templateTransition(reduceMotion))
                Spacer(minLength: 0)
                if theme.show.footer, !theme.footerText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    Text(theme.footerText)
                        .font(theme.font(size: 8))
                        .foregroundStyle(Color(white: 0.45))
                        .lineLimit(2)
                        .frame(maxWidth: .infinity)
                        .multilineTextAlignment(.center)
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 14 * s)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(Color.white)
        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(AppGray.border.opacity(0.6), lineWidth: 0.5))
        .shadow(color: .black.opacity(0.08), radius: 12, x: 0, y: 5)
        .animation(ThemeMotion.crossFade(reduceMotion), value: theme)
        .animation(ThemeMotion.crossFade(reduceMotion), value: kind)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(L("%@ preview", kind.title))
        .accessibilityValue("\(theme.template.title), \(theme.matchingPreset?.localizedName ?? L("Custom color")), \(theme.font.title)")
    }

    // MARK: Pieces

    private var letterhead: some View {
        HStack(alignment: .top, spacing: 10) {
            if let logo, theme.show.logo {
                Image(uiImage: logo)
                    .resizable()
                    .scaledToFit()
                    .frame(maxWidth: 110, maxHeight: theme.logoHeight * 0.5, alignment: .leading)
                    .transition(.opacity)
            } else if !businessName.isEmpty {
                Text(businessName)
                    .font(theme.font(size: 11, weight: .semibold))
                    .foregroundStyle(Color(white: 0.1))
                    .lineLimit(1)
            }
            Spacer(minLength: 0)
            if theme.show.businessContact, !contactLine.isEmpty {
                Text(contactLine)
                    .font(theme.font(size: 7))
                    .foregroundStyle(Color(white: 0.45))
                    .multilineTextAlignment(.trailing)
                    .lineLimit(2)
            }
        }
    }

    private var invoiceBody: some View {
        VStack(alignment: .leading, spacing: 7 * s) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(L("CLIENT"))
                        .font(theme.font(size: 7, weight: .bold))
                        .foregroundStyle(theme.brand)
                    Text(L("Jordan Lee"))
                        .font(theme.font(size: 9, weight: .semibold))
                }
                Spacer()
                Text(L("INVOICE #%@", "1042"))
                    .font(theme.font(size: 7, weight: .bold))
                    .foregroundStyle(bandInk(strong: true))
                    .padding(.horizontal, 8)
                    .padding(.vertical, 5)
                    .frame(width: 120, alignment: .leading)
                    .background(band(strong: true))
            }

            VStack(spacing: 0) {
                HStack {
                    Text(L("DESCRIPTION"))
                    Spacer()
                    Text(L("TOTAL"))
                }
                .font(theme.font(size: 7, weight: .bold))
                .foregroundStyle(bandInk(strong: false))
                .padding(.horizontal, 8)
                .padding(.vertical, 5)
                .background(band(strong: false))

                row(L("Demolition and haul-away"), "$1,200.00", index: 0)
                row(L("Cabinets and installation"), "$6,480.00", index: 1)
                if s >= 1 {
                    row(L("Electrical"), "$960.00", index: 2)
                }
            }

            HStack {
                if theme.show.notes {
                    Text(L("Thank you for your business!"))
                        .font(theme.font(size: 7))
                        .foregroundStyle(Color(white: 0.4))
                        .padding(6)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .modifier(PreviewCard(theme: theme))
                } else {
                    Spacer()
                }
                VStack(alignment: .trailing, spacing: 1) {
                    Text(L("TOTAL"))
                        .font(theme.font(size: 7, weight: .bold))
                        .foregroundStyle(Color(white: 0.45))
                    Text("$8,640.00")
                        .font(theme.font(size: theme.template == .modern ? 15 : 12, weight: .bold))
                        .foregroundStyle(theme.template == .modern ? theme.brand : Color(white: 0.08))
                }
            }
        }
    }

    private var estimateBody: some View {
        VStack(alignment: .leading, spacing: 6 * s) {
            Text(L("ESTIMATE"))
                .font(theme.font(size: 8, weight: .semibold))
                .foregroundStyle(theme.brand)
            Text(L("Kitchen remodel"))
                .font(theme.font(size: 14, weight: .bold))
                .foregroundStyle(Color(white: 0.08))

            sectionTitle(L("ESTIMATE TOTAL"))
            HStack {
                Text(L("Final estimate"))
                    .font(theme.font(size: 8, weight: .semibold))
                    .foregroundStyle(Color(white: 0.45))
                Spacer()
                Text("$24,500.00")
                    .font(theme.font(size: theme.template == .modern ? 15 : 13, weight: .bold))
                    .foregroundStyle(theme.template == .modern ? theme.brand : Color(white: 0.08))
            }
            .padding(8 * s)
            .modifier(PreviewCard(theme: theme))

            sectionTitle(L("PROJECT PLAN"))
            VStack(alignment: .leading, spacing: 3) {
                bullet(L("Remove old cabinets and counters"))
                bullet(L("Install new cabinets and quartz top"))
            }
            .padding(8 * s)
            .frame(maxWidth: .infinity, alignment: .leading)
            .modifier(PreviewCard(theme: theme))

            if theme.show.paymentTerms {
                Text(L("PAYMENT TERMS"))
                    .font(theme.font(size: 7, weight: .bold))
                    .foregroundStyle(theme.brand)
                Text(L("50% deposit, balance on completion."))
                    .font(theme.font(size: 7))
                    .foregroundStyle(Color(white: 0.35))
            }
        }
    }

    private func sectionTitle(_ title: String) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(title)
                .font(theme.font(size: 7, weight: .bold))
                .foregroundStyle(theme.brand)
            Rectangle().fill(theme.brand).frame(height: theme.template == .minimal ? 0.6 : 1)
        }
    }

    private func bullet(_ text: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 5) {
            Text("•").font(theme.font(size: 8, weight: .bold)).foregroundStyle(theme.accent)
            Text(text).font(theme.font(size: 8)).foregroundStyle(Color(white: 0.2))
        }
    }

    private func row(_ title: String, _ amount: String, index: Int) -> some View {
        HStack {
            Text(title).font(theme.font(size: 8, weight: .medium)).lineLimit(1)
            Spacer()
            Text(amount).font(theme.font(size: 8, weight: .semibold))
        }
        .foregroundStyle(Color(white: 0.12))
        .padding(.horizontal, 8)
        .padding(.vertical, 5 * s)
        .background(zebra(index))
        .overlay(alignment: .bottom) {
            Rectangle().fill(Color(white: 0.9)).frame(height: 0.5)
        }
    }

    private func zebra(_ index: Int) -> Color {
        guard index.isMultiple(of: 2) == false else { return .clear }
        switch theme.template {
        case .classic: return Color(white: 0.965)
        case .modern: return theme.brandTint
        case .minimal: return .clear
        }
    }

    private func bandInk(strong: Bool) -> Color {
        switch theme.template {
        case .classic: return theme.brandInk
        case .modern: return strong ? theme.brandInk : theme.brand
        case .minimal: return theme.brand
        }
    }

    @ViewBuilder
    private func band(strong: Bool) -> some View {
        switch theme.template {
        case .classic:
            Rectangle().fill(theme.brand)
        case .modern:
            RoundedRectangle(cornerRadius: theme.radius * 0.6).fill(strong ? theme.brand : theme.brandTint)
        case .minimal:
            VStack(spacing: 0) {
                Spacer(minLength: 0)
                Rectangle().fill(theme.brand).frame(height: 0.8)
            }
        }
    }
}

/// Card fill per template: gray (classic), brand tint (modern), hairline (minimal).
private struct PreviewCard: ViewModifier {
    let theme: DocumentTheme

    func body(content: Content) -> some View {
        content.background {
            switch theme.template {
            case .classic:
                RoundedRectangle(cornerRadius: theme.radius * 0.6).fill(Color(white: 0.965))
            case .modern:
                RoundedRectangle(cornerRadius: theme.radius * 0.6).fill(theme.brandTint)
            case .minimal:
                Rectangle().strokeBorder(Color(white: 0.82), lineWidth: 0.6)
            }
        }
    }
}
