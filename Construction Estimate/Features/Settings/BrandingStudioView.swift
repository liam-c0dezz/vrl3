//
//  BrandingStudioView.swift
//  Construction Estimate
//
//  Settings > Branding: the logo library and the business default document
//  theme, with a live invoice / estimate preview pinned at the top.
//

import SwiftUI
import UIKit

struct BrandingStudioView: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var store = BrandingStore.shared
    @State private var settings = BusinessSettingsStore.shared
    @State private var draft = DocumentTheme()
    @State private var didLoad = false
    @State private var previewKind: DocumentPreviewKind = .invoice
    @State private var showSaved = false

    private var hasChanges: Bool { didLoad && draft.normalized != store.defaultTheme.normalized }

    var body: some View {
        VStack(spacing: 0) {
            previewHeader

            ScrollView {
                VStack(spacing: 16) {
                    BrandingCard(title: L("Logo"), icon: "photo.on.rectangle") {
                        LogoLibraryRow(theme: $draft, allowsManaging: true)
                        Text(L("PNG keeps a transparent background. Touch and hold a logo to rename or delete it."))
                            .font(.system(size: 12))
                            .foregroundStyle(AppGray.secondary)
                    }

                    BrandingCard(title: L("Brand color"), icon: "paintpalette") {
                        ThemeSwatchRow(theme: $draft)
                        Text(L("Used for headings, header bands and totals."))
                            .font(.system(size: 12))
                            .foregroundStyle(AppGray.secondary)
                    }

                    BrandingCard(title: L("Accent"), icon: "circle.lefthalf.filled") {
                        AccentSwatchRow(theme: $draft)
                    }

                    BrandingCard(title: L("Layout"), icon: "rectangle.3.group") {
                        TemplateCardRow(theme: $draft)
                    }

                    BrandingCard(title: L("Font"), icon: "textformat") {
                        segmented(L("Font"), selection: $draft.font, options: DocumentFont.allCases) { $0.title }
                    }

                    BrandingCard(title: L("Size and spacing"), icon: "arrow.up.left.and.arrow.down.right") {
                        Text(L("Logo size"))
                            .font(.system(size: 13, weight: .medium))
                            .foregroundStyle(AppGray.secondary)
                        segmented(L("Logo size"), selection: $draft.logoSize, options: DocumentLogoSize.allCases) { $0.title }
                        Text(L("Density"))
                            .font(.system(size: 13, weight: .medium))
                            .foregroundStyle(AppGray.secondary)
                        segmented(L("Density"), selection: $draft.density, options: DocumentDensity.allCases) { $0.title }
                    }

                    BrandingCard(title: L("Show on documents"), icon: "eye") {
                        toggle(L("Logo"), isOn: $draft.show.logo)
                        Divider()
                        toggle(L("Business contact"), isOn: $draft.show.businessContact)
                        Divider()
                        toggle(L("Payment terms"), isOn: $draft.show.paymentTerms)
                        Divider()
                        toggle(L("Notes"), isOn: $draft.show.notes)
                        Divider()
                        toggle(L("Footer"), isOn: $draft.show.footer)
                    }

                    BrandingCard(title: L("Footer"), icon: "text.alignleft") {
                        TextField(L("Thank you for your business!"), text: $draft.footerText, axis: .vertical)
                            .lineLimit(2...4)
                            .font(.system(size: 16))
                            .padding(12)
                            .background(Color.white)
                            .clipShape(RoundedRectangle(cornerRadius: 11))
                            .overlay(RoundedRectangle(cornerRadius: 11).stroke(AppGray.border.opacity(0.75)))
                            .onChange(of: draft.footerText) { _, text in
                                if text.count > DocumentTheme.footerTextLimit {
                                    draft.footerText = String(text.prefix(DocumentTheme.footerTextLimit))
                                }
                            }
                            .accessibilityLabel(L("Footer text"))
                        Text(L("%@ of %@ characters", "\(draft.footerText.count)", "\(DocumentTheme.footerTextLimit)"))
                            .font(.system(size: 12))
                            .foregroundStyle(AppGray.secondary)
                            .frame(maxWidth: .infinity, alignment: .trailing)
                    }

                    if let error = store.errorMessage {
                        Text(error)
                            .font(.system(size: 13))
                            .foregroundStyle(.red)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .transition(.opacity)
                    }
                }
                .padding(20)
                .padding(.bottom, 82)
            }
        }
        .background(AppGray.bgPale.ignoresSafeArea())
        .navigationTitle(L("Branding"))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.visible, for: .navigationBar)
        .safeAreaInset(edge: .bottom) { saveBar }
        .task {
            guard !didLoad else { return }
            let cached = store.defaultTheme
            draft = cached
            didLoad = true
            if !settings.hasLoaded { await settings.refresh() }
            await store.load()
            // Adopt the server copy only if the user has not started editing.
            if draft == cached { draft = store.defaultTheme }
        }
    }

    // MARK: Preview

    private var previewHeader: some View {
        VStack(spacing: 10) {
            Picker(L("Preview"), selection: $previewKind.animation(ThemeMotion.crossFade(reduceMotion))) {
                ForEach(DocumentPreviewKind.allCases) { Text($0.title).tag($0) }
            }
            .pickerStyle(.segmented)

            DocumentThemePreview(
                theme: draft,
                kind: previewKind,
                logo: store.logoImage(for: draft),
                businessName: settings.profile.businessName,
                contactLine: contactLine
            )
            .frame(height: 236)
        }
        .padding(.horizontal, 20)
        .padding(.top, 8)
        .padding(.bottom, 12)
        .background(AppGray.bgPale)
        .overlay(alignment: .bottom) {
            Divider().overlay(AppGray.border.opacity(0.5))
        }
    }

    private var contactLine: String {
        let profile = settings.profile
        return [profile.phone, profile.email, profile.website]
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
            .joined(separator: "\n")
    }

    // MARK: Save

    private var saveBar: some View {
        Button {
            AppHaptics.tap()
            Task {
                if await store.saveDefaultTheme(draft) {
                    draft = store.defaultTheme
                    withAnimation(ThemeMotion.crossFade(reduceMotion)) { showSaved = true }
                    try? await Task.sleep(for: .seconds(1.6))
                    withAnimation(ThemeMotion.crossFade(reduceMotion)) { showSaved = false }
                }
            }
        } label: {
            HStack(spacing: 8) {
                if store.isSaving {
                    ProgressView().tint(.white)
                } else if showSaved {
                    Image(systemName: "checkmark")
                        .transition(.opacity)
                }
                Text(store.isSaving ? L("Saving…") : (showSaved ? L("Saved") : L("Save Branding")))
                    .font(.system(size: 16, weight: .semibold))
                    .contentTransition(.opacity)
            }
            .foregroundStyle(.white)
            .frame(maxWidth: .infinity)
            .frame(height: 52)
            .background(hasChanges || showSaved ? AppGray.ink : AppGray.borderStrong)
            .clipShape(RoundedRectangle(cornerRadius: 12))
            .animation(ThemeMotion.selection(reduceMotion), value: hasChanges)
        }
        .buttonStyle(.plain)
        .disabled(!hasChanges || store.isSaving)
        .accessibilityHint(L("New estimates and invoices use this branding."))
        .padding(.horizontal, 20)
        .padding(.vertical, 10)
        .background(AppGray.bgPale)
    }

    // MARK: Controls

    private func toggle(_ title: String, isOn: Binding<Bool>) -> some View {
        Toggle(title, isOn: isOn.animation(ThemeMotion.crossFade(reduceMotion)))
            .font(.system(size: 16))
            .foregroundStyle(AppGray.ink)
            .tint(AppBrand.accent)
    }

    private func segmented<T: Hashable & Identifiable>(
        _ title: String,
        selection: Binding<T>,
        options: [T],
        label: @escaping (T) -> String
    ) -> some View {
        Picker(title, selection: selection.animation(ThemeMotion.selection(reduceMotion))) {
            ForEach(options) { Text(label($0)).tag($0) }
        }
        .pickerStyle(.segmented)
    }
}

/// White card with an icon header, matching the Business settings cards.
private struct BrandingCard<Content: View>: View {
    let title: String
    let icon: String
    @ViewBuilder let content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 10) {
                Image(systemName: icon)
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(AppGray.ink)
                    .frame(width: 22)
                    .accessibilityHidden(true)
                Text(title)
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(AppGray.ink)
                    .accessibilityAddTraits(.isHeader)
            }
            content
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(16)
        .background(Color.white)
        .clipShape(RoundedRectangle(cornerRadius: 16))
        .shadow(color: .black.opacity(0.048), radius: 6.4, x: 0, y: 1.6)
    }
}

#Preview("Branding") {
    NavigationStack {
        BrandingStudioView()
    }
}
