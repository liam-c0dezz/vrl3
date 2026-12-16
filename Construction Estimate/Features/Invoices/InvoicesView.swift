//
//  InvoicesView.swift
//  Construction Estimate
//
//  The Invoices tab. Same layout as Projects: top bar with + New, large title, status chips with counts,
//  then a summary card (Outstanding / Overdue / Collected, period menu), a search field and white invoice cards.
//

import SwiftUI

struct InvoicesView: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(TabBarVisibility.self) private var tabBar

    @State private var store = InvoiceStore.shared
    @State private var clientStore = ClientStore.shared
    @State private var statusFilter: String?
    @State private var last12Months = false
    @State private var searchText = ""
    @State private var editingInvoice: Invoice?
    @State private var createAction: ProjectQuickCreateAction?
    @State private var subscriptionError: String?

    /// True only when the screen is pushed on a stack; as a main tab it keeps the tab bar and has no back button.
    private let showsBack: Bool

    static let statuses = ["Draft", "Scheduled", "Sent", "Overdue", "Paid"]

    /// `initialTab` preselects a status ("Draft", "Sent", "Paid"); nil shows all.
    init(initialTab: String? = nil, showsBack: Bool = false) {
        _statusFilter = State(initialValue: initialTab)
        self.showsBack = showsBack
    }

    // MARK: Data

    private var inPeriod: [Invoice] {
        guard last12Months, let cutoff = Calendar.current.date(byAdding: .month, value: -12, to: Date()) else {
            return store.invoices
        }
        return store.invoices.filter { $0.createdAt >= cutoff }
    }

    private var visibleInvoices: [Invoice] {
        let query = searchText.trimmingCharacters(in: .whitespacesAndNewlines)
        return inPeriod
            .filter { Self.matches($0, statusFilter) }
            .filter { invoice in
                guard !query.isEmpty else { return true }
                return clientName(for: invoice).localizedCaseInsensitiveContains(query)
                    || invoice.invoiceNumber.localizedCaseInsensitiveContains(query)
                    || invoice.title.localizedCaseInsensitiveContains(query)
            }
            .sorted { $0.createdAt > $1.createdAt }
    }

    private func count(for filter: String?) -> Int {
        inPeriod.filter { Self.matches($0, filter) }.count
    }

    /// Billed but not yet paid (drafts are not billed yet).
    private var outstanding: Double {
        inPeriod.filter { !Self.isStatus($0, "Paid") && !Self.isStatus($0, "Draft") }.reduce(0) { $0 + $1.total }
    }

    private var overdue: Double {
        inPeriod.filter { Self.isOverdue($0) }.reduce(0) { $0 + $1.total }
    }

    private var collected: Double {
        inPeriod.filter { Self.isStatus($0, "Paid") }.reduce(0) { $0 + $1.total }
    }

    private func clientName(for invoice: Invoice) -> String {
        if let id = invoice.clientId, let client = clientStore.clients.first(where: { $0.id == id }), !client.name.isEmpty {
            return client.name
        }
        return invoice.title.isEmpty ? L("No client") : invoice.title
    }

    static func isStatus(_ invoice: Invoice, _ status: String) -> Bool {
        invoice.status.caseInsensitiveCompare(status) == .orderedSame
    }

    /// Sent (or scheduled) and past its due date.
    static func isOverdue(_ invoice: Invoice) -> Bool {
        guard !isStatus(invoice, "Paid"), !isStatus(invoice, "Draft"), let due = invoice.dueAt else { return false }
        return due < Calendar.current.startOfDay(for: Date())
    }

    /// "Overdue" is derived from the due date; every other filter is the stored status. nil matches all.
    static func matches(_ invoice: Invoice, _ filter: String?) -> Bool {
        guard let filter else { return true }
        if filter == "Overdue" { return isOverdue(invoice) }
        return isStatus(invoice, filter)
    }

    private func money(_ value: Double) -> String {
        value.formatted(.currency(code: "USD").precision(.fractionLength(2)).locale(appLocale))
    }

    // MARK: Body

    var body: some View {
        VStack(spacing: 0) {
            if showsBack {
                backHeader
            } else {
                TopNavBar(onNewTapped: startNewInvoice)
            }

            HStack {
                Text(L("Invoices"))
                    .font(.system(size: 32, weight: .bold))
                Spacer()
            }
            .padding(.horizontal, 20)
            .padding(.bottom, 16)

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    FilterTabButton(title: "All", count: count(for: nil), isSelected: statusFilter == nil) {
                        statusFilter = nil
                    }
                    ForEach(Self.statuses, id: \.self) { status in
                        FilterTabButton(title: status, count: count(for: status), isSelected: statusFilter == status) {
                            statusFilter = status
                        }
                    }
                }
                .padding(.horizontal, 20)
            }
            .padding(.bottom, 20)

            ScrollView {
                VStack(spacing: 12) {
                    summaryCard
                    searchField
                    if visibleInvoices.isEmpty {
                        emptyState
                    } else {
                        ForEach(visibleInvoices) { invoice in
                            HapticButton {
                                editingInvoice = invoice
                            } label: {
                                InvoiceCard(invoice: invoice, clientName: clientName(for: invoice))
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
                .padding(.horizontal, 20)
                .padding(.bottom, 140)
            }
            .scrollDismissesKeyboard(.interactively)
        }
        .toolbar(.hidden, for: .navigationBar)
        .onAppear { if showsBack { tabBar.isHidden = true } }
        .onDisappear { if showsBack { tabBar.isHidden = false } }
        .task {
            await store.refresh()
            if clientStore.clients.isEmpty { await clientStore.refresh() }
        }
        .sheet(item: $editingInvoice) { invoice in
            NavigationStack {
                InvoiceDetailView(invoice: invoice) { savedInvoice in
                    store.update(savedInvoice)
                }
            }
        }
        .fullScreenCover(item: $createAction) { action in
            ProjectActionPickerView(action: action)
        }
        .alert(
            L("Subscription unavailable"),
            isPresented: Binding(
                get: { subscriptionError != nil },
                set: { if !$0 { subscriptionError = nil } }
            )
        ) {
            Button(L("OK"), role: .cancel) {}
        } message: {
            Text(subscriptionError ?? L("Please try again."))
        }
    }

    private func startNewInvoice() {
        SuperwallService.performPremiumAction(
            .createInvoice,
            params: ["source": "invoices_screen"],
            onFailure: { subscriptionError = $0 },
            action: { createAction = .invoice }
        )
    }

    // MARK: Header (only when pushed)

    private var backHeader: some View {
        HStack(spacing: 12) {
            HapticButton {
                tabBar.isHidden = false
                dismiss()
            } label: {
                Image(systemName: "arrow.left")
                    .font(.system(size: 16, weight: .medium))
                    .foregroundColor(AppGray.ink)
                    .frame(width: 44, height: 44)
                    .background(AppGray.pill)
                    .clipShape(Circle())
                    .overlay(Circle().strokeBorder(Color.black.opacity(0.07), lineWidth: 0.5))
            }
            .buttonStyle(.plain)
            .accessibilityLabel(L("Back"))

            Spacer()

            HapticButton(action: startNewInvoice) {
                HStack(spacing: 6) {
                    Image(systemName: "plus")
                        .font(.system(size: 15, weight: .semibold))
                    Text(L("New"))
                        .font(.system(size: 17, weight: .semibold))
                }
                .foregroundColor(.white)
                .padding(.horizontal, 22)
                .padding(.vertical, 15)
                .background(AppBrand.accent)
                .clipShape(Capsule())
            }
            .buttonStyle(.plain)
        }
        .padding(.horizontal, 20)
        .padding(.top, 8)
        .padding(.bottom, 12)
    }

    // MARK: Summary

    private var summaryCard: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack {
                Text(L("Summary"))
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundColor(AppGray.ink)
                Spacer()
                periodMenu
            }

            HStack(alignment: .top, spacing: 10) {
                metric(L("Outstanding"), money(outstanding), color: AppGray.ink)
                metric(L("Overdue"), money(overdue), color: overdue > 0 ? Color(hex: 0xB42318) : AppGray.ink)
                metric(L("Collected"), money(collected), color: Color(hex: 0x1E7B34))
            }
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.white)
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Color.black.opacity(0.06), lineWidth: 0.5))
        .shadow(color: .black.opacity(0.04), radius: 8, x: 0, y: 2)
    }

    private func metric(_ label: String, _ value: String, color: Color) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(label)
                .font(.system(size: 13))
                .foregroundColor(AppGray.secondary)
            Text(value)
                .font(.system(size: 17, weight: .semibold))
                .foregroundColor(color)
                .monospacedDigit()
                .lineLimit(1)
                .minimumScaleFactor(0.7)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }

    private var periodMenu: some View {
        Menu {
            Button {
                last12Months = false
            } label: {
                if !last12Months { Label(L("All time"), systemImage: "checkmark") } else { Text(L("All time")) }
            }
            Button {
                last12Months = true
            } label: {
                if last12Months { Label(L("Last 12 months"), systemImage: "checkmark") } else { Text(L("Last 12 months")) }
            }
        } label: {
            HStack(spacing: 6) {
                Text(last12Months ? L("Last 12 months") : L("All time"))
                    .font(.system(size: 14, weight: .medium))
                Image(systemName: "chevron.down")
                    .font(.system(size: 10, weight: .semibold))
                    .foregroundColor(AppGray.secondary)
            }
            .foregroundColor(AppGray.ink)
            .padding(.horizontal, 12)
            .frame(height: 32)
            .background(AppGray.pill)
            .clipShape(Capsule())
        }
        .accessibilityLabel(L("Choose period"))
    }

    // MARK: Search

    private var searchField: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass")
                .font(.system(size: 15, weight: .medium))
                .foregroundColor(AppGray.secondary)
            TextField(L("Search client or invoice number"), text: $searchText)
                .font(.system(size: 17))
                .submitLabel(.search)
                .autocorrectionDisabled()
            if !searchText.isEmpty {
                Button {
                    searchText = ""
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .foregroundColor(AppGray.muted)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(L("Clear search"))
            }
        }
        .padding(.horizontal, 14)
        .frame(height: 44)
        .background(Color.white)
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(AppGray.border, lineWidth: 1))
    }

    // MARK: Empty state

    private var emptyState: some View {
        let filtered = statusFilter != nil || last12Months || !searchText.isEmpty
        return VStack(spacing: 14) {
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .fill(LinearGradient(colors: [AppBrand.light, AppBrand.accent], startPoint: .topLeading, endPoint: .bottomTrailing))
                .frame(width: 52, height: 52)
                .overlay(
                    Image(systemName: "doc.text")
                        .font(.system(size: 22, weight: .semibold))
                        .foregroundColor(.white)
                )
                .padding(.top, 10)

            Text(filtered ? L("Nothing matches") : L("No invoices yet"))
                .font(.system(size: 17, weight: .semibold))
                .foregroundColor(AppGray.ink)

            Text(filtered
                 ? L("Try a different status, period or search.")
                 : L("Create an invoice from a project and it will appear here."))
                .font(.system(size: 14))
                .foregroundColor(AppGray.secondary)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)

            if filtered {
                HapticButton("Show all invoices") {
                    withAnimation(.snappy) {
                        statusFilter = nil
                        last12Months = false
                        searchText = ""
                    }
                }
                .font(.system(size: 15, weight: .semibold))
                .foregroundColor(AppBrand.accent)
                .frame(minHeight: 44)
            } else {
                HapticButton("Create invoice", action: startNewInvoice)
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundColor(AppBrand.accent)
                    .frame(minHeight: 44)
            }
        }
        .padding(.horizontal, 24)
        .padding(.vertical, 20)
        .frame(maxWidth: .infinity)
        .background(Color.white)
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Color.black.opacity(0.05), lineWidth: 0.5))
    }
}

// MARK: - Card

/// A white invoice card in the Projects card style: number and status pill, client, project title, amount and due text.
struct InvoiceCard: View {
    let invoice: Invoice
    let clientName: String

    private var due: (text: String, color: Color) {
        let calendar = Calendar.current
        if InvoicesView.isStatus(invoice, "Paid") {
            let date = invoice.createdAt.formatted(Date.FormatStyle().month(.abbreviated).day().locale(appLocale))
            return (L("Issued %@", date), AppGray.secondary)
        }
        guard let dueAt = invoice.dueAt else { return ("", AppGray.secondary) }
        if InvoicesView.isOverdue(invoice) {
            let days = max(1, calendar.dateComponents([.day], from: calendar.startOfDay(for: dueAt), to: calendar.startOfDay(for: Date())).day ?? 1)
            return (days == 1 ? L("1 day overdue") : L("%@ days overdue", days.formatted()), Color(hex: 0xB42318))
        }
        if calendar.isDateInToday(dueAt) { return (L("Due today"), Color(hex: 0x8A5A00)) }
        let date = dueAt.formatted(Date.FormatStyle().month(.abbreviated).day().locale(appLocale))
        return (L("Due %@", date), AppGray.secondary)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(invoice.invoiceNumber)
                    .font(.system(size: 13))
                    .foregroundColor(AppGray.secondary)
                Spacer()
                InvoiceStatusPill(invoice: invoice)
            }
            Text(clientName)
                .font(.system(size: 17, weight: .semibold))
                .foregroundColor(.black)
                .lineLimit(1)
            if !invoice.title.isEmpty {
                Text(invoice.title)
                    .font(.system(size: 14))
                    .foregroundColor(AppGray.secondary)
                    .lineLimit(1)
            }
            HStack(alignment: .firstTextBaseline) {
                Text(invoice.formattedTotal)
                    .font(.system(size: 20, weight: .bold))
                    .foregroundColor(.black)
                    .monospacedDigit()
                Spacer()
                Text(due.text)
                    .font(.system(size: 13, weight: .medium))
                    .foregroundColor(due.color)
            }
        }
        .padding(23)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.white)
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .shadow(color: .black.opacity(0.08), radius: 8, x: 0, y: 5)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

/// A smaller row for lists inside other screens (the client detail).
struct InvoiceListRow: View {
    let invoice: Invoice
    let clientName: String

    var body: some View {
        HStack(spacing: 14) {
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .fill(AppBrand.accent.opacity(0.08))
                .frame(width: 44, height: 44)
                .overlay(
                    Image(systemName: "doc.text")
                        .font(.system(size: 17, weight: .medium))
                        .foregroundColor(AppBrand.accent)
                )

            VStack(alignment: .leading, spacing: 3) {
                Text(clientName)
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundColor(AppGray.ink)
                    .lineLimit(1)
                Text(invoice.invoiceNumber)
                    .font(.system(size: 13))
                    .foregroundColor(AppGray.secondary)
            }

            Spacer(minLength: 8)

            VStack(alignment: .trailing, spacing: 5) {
                Text(invoice.formattedTotal)
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundColor(AppGray.ink)
                    .monospacedDigit()
                InvoiceStatusPill(invoice: invoice)
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 14)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

struct InvoiceStatusPill: View {
    let invoice: Invoice

    private var style: (text: String, foreground: Color, background: Color) {
        if InvoicesView.isStatus(invoice, "Paid") {
            return (L("Paid"), Color(hex: 0x1E7B34), Color(hex: 0xE5F4E8))
        }
        if InvoicesView.isStatus(invoice, "Draft") {
            return (L("Draft"), AppGray.itemText, AppGray.pill)
        }
        if InvoicesView.isStatus(invoice, "Scheduled") {
            return (L("Scheduled"), AppBrand.accent, AppBrand.accent.opacity(0.1))
        }
        if InvoicesView.isOverdue(invoice) {
            return (L("Overdue"), Color(hex: 0xB42318), Color(hex: 0xFDECEC))
        }
        if let due = invoice.dueAt, Calendar.current.isDateInToday(due) {
            return (L("Due today"), Color(hex: 0x8A5A00), Color(hex: 0xFFF1CC))
        }
        return (L("Sent"), AppBrand.accent, AppBrand.accent.opacity(0.1))
    }

    var body: some View {
        let style = style
        Text(style.text)
            .font(.system(size: 11.5, weight: .semibold))
            .foregroundColor(style.foreground)
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .background(style.background)
            .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
    }
}

#Preview {
    NavigationStack {
        InvoicesView()
    }
    .environment(TabBarVisibility())
    .environment(AuthStore())
}
