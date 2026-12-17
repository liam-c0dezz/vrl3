//
//  ContentView.swift
//  Construction Estimate
//
//

import SwiftUI
import Observation
import StoreKit

/// Lets pushed screens (e.g. a project) hide the floating bottom nav.
@Observable final class TabBarVisibility {
    var isHidden = false
    /// The invoice editor pushed over the current tab. While it is open the dock capsule shows its sections.
    var invoiceEditor: InvoiceEditorRequest?
    /// The editor section the dock has selected; the editor scrolls to it.
    var editorSection: InvoiceEditorSection = .details
    /// Mirrors the system Reduce Motion setting (set by `ContentView`) so open/close can crossfade instead.
    var reduceMotion = false

    /// What the dock capsule shows instead of the four tabs (the capsule morphs, see `BottomTabBar`).
    var editorDock: EditorDock? {
        guard invoiceEditor != nil else { return nil }
        return EditorDock(
            items: InvoiceEditorSection.allCases.map { .init(id: $0.rawValue, icon: $0.icon, label: $0.label) },
            selectedID: editorSection.rawValue,
            onSelect: { [weak self] id in
                guard let self, let section = InvoiceEditorSection(rawValue: id) else { return }
                withAnimation(self.reduceMotion ? nil : .spring(response: 0.42, dampingFraction: 0.78)) {
                    self.editorSection = section
                }
            }
        )
    }

    /// Pushes the invoice editor over the current screen. The only way back is the editor's back button.
    func openInvoiceEditor(_ invoice: Invoice, onSave: @escaping (Invoice) -> Void) {
        editorSection = .details
        withAnimation(DockMotion.push(opening: true, reduceMotion: reduceMotion)) {
            invoiceEditor = InvoiceEditorRequest(invoice: invoice, onSave: onSave)
        }
    }

    func closeInvoiceEditor() {
        withAnimation(DockMotion.push(opening: false, reduceMotion: reduceMotion)) {
            invoiceEditor = nil
        }
    }
    /// Switches to the Invoices tab with an optional status filter ("Draft", "Sent", "Paid"); set by `ContentView`.
    var openInvoices: ((String?) -> Void)?
}

/// An invoice open in the pushed editor, and where its edits go.
struct InvoiceEditorRequest: Identifiable {
    let invoice: Invoice
    let onSave: (Invoice) -> Void
    var id: UUID { invoice.id }
}

/// The invoice editor's sections, shown in the dock capsule while the editor is open.
enum InvoiceEditorSection: String, CaseIterable {
    case details, items, payment, style, preview

    var icon: String {
        switch self {
        case .details: return "doc.text"
        case .items: return "list.bullet"
        case .payment: return "creditcard"
        case .style: return "paintpalette"
        case .preview: return "eye"
        }
    }

    var label: String {
        switch self {
        case .details: return "Details"
        case .items: return "Items"
        case .payment: return "Payment"
        case .style: return "Style"
        case .preview: return "Preview"
        }
    }
}

extension View {
    /// Opens `item` in the pushed invoice editor (instead of a sheet) whenever it is set, then clears it.
    func dockedInvoiceEditor(_ item: Binding<Invoice?>, onSave: @escaping (Invoice) -> Void) -> some View {
        modifier(DockedInvoiceEditorPresenter(item: item, onSave: onSave))
    }
}

private struct DockedInvoiceEditorPresenter: ViewModifier {
    @Binding var item: Invoice?
    let onSave: (Invoice) -> Void
    @Environment(TabBarVisibility.self) private var tabBar

    func body(content: Content) -> some View {
        content.onChange(of: item?.id) { _, id in
            guard id != nil, let invoice = item else { return }
            item = nil
            tabBar.openInvoiceEditor(invoice, onSave: onSave)
        }
    }
}

/// The page behind a pushed editor: it slides a third of the way left and dims, like a navigation push.
private struct PushedBehind: ViewModifier {
    let active: Bool
    let reduceMotion: Bool

    func body(content: Content) -> some View {
        let shift = active && !reduceMotion
        content
            .visualEffect { view, proxy in
                view.offset(x: shift ? -proxy.size.width * 0.3 : 0)
            }
            .overlay {
                Color.black.opacity(active ? 0.10 : 0)
                    .ignoresSafeArea()
                    .allowsHitTesting(false)
            }
            .allowsHitTesting(!active)
            .accessibilityHidden(active)
    }
}

struct ContentView: View {
    @State private var selectedTabIndex: Int = 0
    @State private var invoiceFilter: String?
    @State private var invoiceFilterToken = 0
    @State private var tabBar = TabBarVisibility()
    @State private var showSupport = false
    @Environment(\.requestReview) private var requestReview
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    private var retention: RetentionCenter { RetentionCenter.shared }

    var body: some View {
        ZStack(alignment: .bottom) {
            // Background
            LinearGradient(
                colors: [.white, AppGray.bgPale],
                startPoint: .top,
                endPoint: .bottom
            )
            .ignoresSafeArea()

            // Main content based on selected tab
            NavigationStack {
                Group {
                    switch selectedTabIndex {
                    case 0:
                        DashboardHomeView(onOpenProjects: {
                            selectedTabIndex = 1
                        })
                    case 1:
                        HomeView()
                    case 2:
                        // Re-created when Home asks for a status ("Draft", "Sent", "Paid") so the filter applies.
                        InvoicesView(initialTab: invoiceFilter)
                            .id(invoiceFilterToken)
                    case 3:
                        ClientsView()
                    default:
                        DashboardHomeView(onOpenProjects: {
                            selectedTabIndex = 1
                        })
                    }
                }
            }
            .environment(tabBar)
            .modifier(PushedBehind(active: tabBar.invoiceEditor != nil, reduceMotion: reduceMotion))

            // The invoice editor, pushed over whichever screen opened it.
            if let request = tabBar.invoiceEditor {
                NavigationStack {
                    InvoiceDetailView(invoice: request.invoice, onSave: request.onSave, onClose: { tabBar.closeInvoiceEditor() })
                }
                .id(request.id)
                .environment(tabBar)
                .shadow(color: AppBrand.dark.opacity(reduceMotion ? 0 : 0.18), radius: 24, x: -6)
                .transition(reduceMotion ? .opacity : .move(edge: .trailing))
                .zIndex(1)
            }

            // Bottom Tab Bar (hidden once you're inside a project; it rises back as the editor's dock)
            if !tabBar.isHidden || tabBar.invoiceEditor != nil {
                VStack(spacing: 0) {
                    Spacer()

                    if selectedTabIndex == 0 && tabBar.invoiceEditor == nil {
                        HStack {
                            Spacer()
                            helpButton
                        }
                        .padding(.trailing, 20)
                        .padding(.bottom, 16)
                    }

                    BottomTabBar(selectedIndex: $selectedTabIndex, editor: tabBar.editorDock)
                }
                .background(alignment: .bottom) { TabBarScrollEdge() }
                .ignoresSafeArea(.container, edges: .bottom)
                .transition(reduceMotion ? .opacity : .move(edge: .bottom).combined(with: .opacity))
                .zIndex(2)
            }
        }
        .onChange(of: reduceMotion, initial: true) { _, value in tabBar.reduceMotion = value }
        .onAppear {
            tabBar.openInvoices = { status in
                invoiceFilter = status
                invoiceFilterToken += 1
                withAnimation(.spring(response: 0.42, dampingFraction: 0.7)) { selectedTabIndex = 2 }
            }
        }
        .onChange(of: AppRouter.shared.pending, initial: true) { _, route in
            // Routes handled on Home need the Home tab; the top bar handles the rest.
            switch route {
            case .home?, .recap?, .newEstimate?:
                selectedTabIndex = 0
                tabBar.isHidden = false
            default:
                break
            }
        }
        .onChange(of: retention.shouldRequestReview) { _, shouldAsk in
            guard shouldAsk else { return }
            retention.shouldRequestReview = false
            requestReview()
        }
        .sheet(isPresented: Binding(
            get: { retention.shouldOfferNotifications },
            set: { if !$0 { retention.shouldOfferNotifications = false } }
        )) {
            NotificationPrePromptSheet()
                .presentationDetents([.height(430)])
                .presentationDragIndicator(.visible)
                .presentationCornerRadius(28)
                .presentationBackground(Color.white)
        }
        .sheet(isPresented: $showSupport) {
            SupportContactSheet()
                .presentationDetents([.height(350)])
                .presentationDragIndicator(.visible)
                .presentationCornerRadius(28)
                .presentationBackground(Color.white)
        }
    }

    private var helpButton: some View {
        HapticButton { showSupport = true } label: {
            Text(L("Help?"))
                .font(.system(size: 17, weight: .semibold))
                .foregroundStyle(Color.white)
                .padding(.horizontal, 22)
                .padding(.vertical, 15)
                .background(AppBrand.accent)
                .clipShape(Capsule())
                .overlay(Capsule().strokeBorder(Color.black.opacity(0.12), lineWidth: 0.5).allowsHitTesting(false))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(L("Help and support"))
    }
}

#Preview {
    ContentView()
        .environment(AuthStore())
}
