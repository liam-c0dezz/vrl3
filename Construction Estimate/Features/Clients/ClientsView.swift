//
//  ClientsView.swift
//  Construction Estimate
//

import SwiftUI

struct ClientsView: View {
    @State private var store = ClientStore.shared
    @State private var showNewClient = false

    var body: some View {
        VStack(spacing: 0) {
            TopNavBar(onNewTapped: { showNewClient = true })

            HStack {
                Text(L("Clients"))
                    .font(.system(size: 32, weight: .bold))
                Spacer()
            }
            .padding(.horizontal, 20)
            .padding(.bottom, 16)

            ScrollView {
                VStack(spacing: 10) {
                    ForEach(store.clients) { client in
                        HapticNavigationLink(destination: ClientDetailView(clientId: client.id)) {
                            ClientRow(client: client)
                        }
                        .buttonStyle(PlainButtonStyle())
                    }
                }
                .padding(.horizontal, 20)
                .padding(.bottom, 120)
            }
        }
        .sheet(isPresented: $showNewClient) {
            NewClientSheet(onSave: { client in
                store.add(client)
                showNewClient = false
            })
            .presentationDetents([.large])
        }
        .task {
            await store.refresh()
        }
    }
}

// MARK: - Client Detail
/// A client's page: contact, quick actions, billing totals, their projects and invoices, and New invoice.
/// Same chrome as the project detail (back circle, tab bar hidden). Editing lives behind the Edit button.
struct ClientDetailView: View {
    let clientId: UUID

    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    @Environment(TabBarVisibility.self) private var tabBar

    @State private var clientStore = ClientStore.shared
    @State private var projectStore = ProjectStore.shared
    @State private var invoiceStore = InvoiceStore.shared
    @State private var showEdit = false
    @State private var editingInvoice: Invoice?
    @State private var showProjectPicker = false
    @State private var subscriptionError: String?

    private var client: Client? { clientStore.clients.first { $0.id == clientId } }
    private var projects: [Project] { projectStore.projects.filter { $0.clientId == clientId } }
    private var invoices: [Invoice] {
        invoiceStore.invoices.filter { $0.clientId == clientId }.sorted { $0.createdAt > $1.createdAt }
    }
    private var billed: Double { invoices.filter { !InvoicesView.isStatus($0, "Draft") }.reduce(0) { $0 + $1.total } }
    private var paid: Double { invoices.filter { InvoicesView.isStatus($0, "Paid") }.reduce(0) { $0 + $1.total } }
    private var overdueCount: Int { invoices.filter { InvoicesView.isOverdue($0) }.count }

    var body: some View {
        VStack(spacing: 0) {
            header

            if let client {
                ScrollView {
                    VStack(spacing: 0) {
                        profile(client)

                        VStack(spacing: 24) {
                            totalsCard
                            projectsSection
                            invoicesSection
                            if !projects.isEmpty { newInvoiceButton }
                        }
                        .padding(.horizontal, 20)
                        .padding(.top, 20)
                        .padding(.bottom, 60)
                    }
                }
            } else {
                Spacer()
            }
        }
        .background(AppGray.bgPale.ignoresSafeArea())
        .toolbar(.hidden, for: .navigationBar)
        .onAppear { tabBar.isHidden = true }
        .onDisappear { tabBar.isHidden = false }
        .task {
            await invoiceStore.refresh()
            await projectStore.refresh()
        }
        .sheet(isPresented: $showEdit) {
            if let client {
                NewClientSheet(client: client, onSave: { updated in
                    clientStore.update(updated)
                    showEdit = false
                }, onDelete: {
                    clientStore.delete(client.id)
                    showEdit = false
                    dismiss()
                })
                .presentationDetents([.large])
            }
        }
        .sheet(item: $editingInvoice) { invoice in
            NavigationStack {
                InvoiceDetailView(invoice: invoice) { saved in
                    invoiceStore.update(saved)
                }
            }
        }
        .fullScreenCover(isPresented: $showProjectPicker) {
            ProjectActionPickerView(action: .invoice, clientId: clientId)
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

    // MARK: Pieces

    private var header: some View {
        HStack(spacing: 10) {
            HapticButton { dismiss() } label: {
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

            HapticButton { showEdit = true } label: {
                Text(L("Edit"))
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundColor(AppBrand.accent)
                    .padding(.horizontal, 18)
                    .frame(height: 44)
                    .background(AppGray.pill)
                    .clipShape(Capsule())
            }
            .buttonStyle(.plain)
        }
        .padding(.horizontal, 20)
        .padding(.top, 8)
        .padding(.bottom, 12)
        .background(Color.white)
    }

    private func profile(_ client: Client) -> some View {
        VStack(spacing: 3) {
            Text(client.initials)
                .font(.system(size: 27, weight: .semibold))
                .kerning(0.5)
                .foregroundColor(.white)
                .frame(width: 76, height: 76)
                .background(LinearGradient(colors: [AppBrand.dark, AppBrand.accent], startPoint: .topLeading, endPoint: .bottomTrailing))
                .clipShape(Circle())
                .shadow(color: AppBrand.dark.opacity(0.3), radius: 10, x: 0, y: 8)
                .padding(.bottom, 10)
                .accessibilityHidden(true)
            Text(client.name)
                .font(.system(size: 26, weight: .bold))
                .foregroundColor(AppGray.ink)
                .multilineTextAlignment(.center)
                .accessibilityAddTraits(.isHeader)
            if !client.company.isEmpty {
                Text(client.company)
                    .font(.system(size: 15, weight: .medium))
                    .foregroundColor(AppGray.itemText)
            }
            let contact = [client.phone, client.email].filter { !$0.isEmpty }.joined(separator: "  ·  ")
            if !contact.isEmpty {
                Text(contact)
                    .font(.system(size: 14))
                    .foregroundColor(InvoiceTheme.secondaryText)
                    .multilineTextAlignment(.center)
            }

            HStack(spacing: 10) {
                actionButton("phone.fill", L("Call"), enabled: !client.phone.isEmpty) { open("tel", client.phone) }
                actionButton("message.fill", L("Text"), enabled: !client.phone.isEmpty) { open("sms", client.phone) }
                actionButton("envelope.fill", L("Email"), enabled: !client.email.isEmpty) { open("mailto", client.email) }
            }
            .padding(.top, 16)
        }
        .padding(.horizontal, 20)
        .padding(.top, 4)
        .padding(.bottom, 20)
        .frame(maxWidth: .infinity)
        .background(Color.white)
        .overlay(alignment: .bottom) { Rectangle().fill(Color.black.opacity(0.08)).frame(height: 0.5) }
    }

    /// A contact tile: icon over label, 64 pt tall. Without a phone or email it is greyed out and does nothing.
    private func actionButton(_ icon: String, _ title: String, enabled: Bool, action: @escaping () -> Void) -> some View {
        HapticButton(action: action) {
            VStack(spacing: 5) {
                Image(systemName: icon)
                    .font(.system(size: 17, weight: .semibold))
                    .frame(height: 20)
                Text(title)
                    .font(.system(size: 13, weight: .semibold))
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
            }
            .foregroundColor(enabled ? AppBrand.accent : AppGray.muted)
            .frame(maxWidth: .infinity)
            .frame(height: 64)
            .background(enabled ? InvoiceTheme.tint : AppGray.pill)
            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        }
        .buttonStyle(LiquidGlassPressStyle())
        .disabled(!enabled)
    }

    private func open(_ scheme: String, _ value: String) {
        let allowed = scheme == "mailto" ? value : value.filter { $0.isNumber || $0 == "+" }
        guard let url = URL(string: "\(scheme):\(allowed)") else { return }
        openURL(url)
    }

    private var totalsCard: some View {
        let owed = max(0, billed - paid)
        return VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .top, spacing: 10) {
                MoneyMetric(label: L("Billed"), value: billed)
                MoneyMetric(label: L("Paid"), value: paid, color: InvoiceTheme.paid)
                MoneyMetric(label: L("Outstanding"), value: owed, color: overdueCount > 0 ? InvoiceTheme.overdue : AppGray.ink)
            }
            if overdueCount > 0 {
                Rectangle().fill(AppGray.badge).frame(height: 0.5)
                Label(
                    overdueCount == 1 ? L("1 invoice overdue") : L("%@ invoices overdue", overdueCount.formatted()),
                    systemImage: "exclamationmark.circle"
                )
                .font(.system(size: 13, weight: .medium))
                .foregroundColor(InvoiceTheme.overdue)
                .padding(.top, -2)
            }
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.white)
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Color.black.opacity(0.06), lineWidth: 0.5))
        .shadow(color: .black.opacity(0.04), radius: 8, x: 0, y: 2)
    }

    /// A section title with the number of rows beside it, like the counts in the filter chips.
    private func sectionTitle(_ title: String, count: Int) -> some View {
        HStack(spacing: 8) {
            Text(title)
                .font(.system(size: 20, weight: .semibold))
                .foregroundColor(AppGray.ink)
            Text(count.formatted())
                .font(.system(size: 12, weight: .semibold))
                .foregroundColor(InvoiceTheme.secondaryText)
                .padding(.horizontal, 6)
                .frame(minWidth: 22, minHeight: 22)
                .background(Color(UIColor.systemGray).opacity(0.14))
                .clipShape(Capsule())
        }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }

    private var projectsSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            sectionTitle(L("Projects"), count: projects.count)
            if projects.isEmpty {
                emptyNote(L("No projects yet"))
            } else {
                listCard {
                    ForEach(Array(projects.enumerated()), id: \.element.id) { index, project in
                        HapticNavigationLink(destination: ProjectDetailView(
                            project: project,
                            onSave: nil,
                            onUpdate: { updated in projectStore.update(updated) }
                        )) {
                            HStack(spacing: 14) {
                                Image(systemName: "folder.fill")
                                    .font(.system(size: 17, weight: .medium))
                                    .foregroundColor(AppBrand.accent)
                                    .frame(width: 44, height: 44)
                                    .background(AppBrand.accent.opacity(0.08))
                                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                                VStack(alignment: .leading, spacing: 3) {
                                    Text(project.title)
                                        .font(.system(size: 16, weight: .semibold))
                                        .foregroundColor(AppGray.ink)
                                        .lineLimit(2)
                                        .multilineTextAlignment(.leading)
                                    Text("\(project.projectNumber) · \(L(project.workflowStatus))")
                                        .font(.system(size: 13))
                                        .foregroundColor(InvoiceTheme.secondaryText)
                                        .lineLimit(1)
                                }
                                Spacer(minLength: 8)
                                Text(MoneyText.string(project.price))
                                    .font(.system(size: 16, weight: .semibold))
                                    .foregroundColor(AppGray.ink)
                                    .monospacedDigit()
                                    .lineLimit(1)
                                    .layoutPriority(1)
                                Image(systemName: "chevron.right")
                                    .font(.system(size: 12, weight: .semibold))
                                    .foregroundColor(AppGray.muted)
                            }
                            .padding(.horizontal, 16)
                            .padding(.vertical, 14)
                            .frame(minHeight: 72)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        if index < projects.count - 1 { rowDivider }
                    }
                }
            }
        }
    }

    private var invoicesSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            sectionTitle(L("Invoices"), count: invoices.count)
            if invoices.isEmpty {
                emptyNote(L("No invoices yet"))
            } else {
                listCard {
                    ForEach(Array(invoices.enumerated()), id: \.element.id) { index, invoice in
                        HapticButton { editingInvoice = invoice } label: {
                            InvoiceListRow(invoice: invoice, title: invoice.title)
                        }
                        .buttonStyle(.plain)
                        if index < invoices.count - 1 { rowDivider }
                    }
                }
            }
        }
    }

    private var newInvoiceButton: some View {
        HapticButton(action: startNewInvoice) {
            HStack(spacing: 8) {
                Image(systemName: "plus")
                    .font(.system(size: 15, weight: .semibold))
                Text(L("New invoice"))
                    .font(.system(size: 17, weight: .semibold))
            }
            .foregroundColor(.white)
            .frame(maxWidth: .infinity)
            .frame(height: 50)
            .background(AppBrand.accent)
            .clipShape(Capsule())
            .shadow(color: AppBrand.accent.opacity(0.3), radius: 10, x: 0, y: 8)
        }
        .buttonStyle(LiquidGlassPressStyle())
    }

    /// One project goes straight to the editor; several open the project picker limited to this client.
    private func startNewInvoice() {
        SuperwallService.performPremiumAction(
            .createInvoice,
            params: ["source": "client_detail"],
            onFailure: { subscriptionError = $0 },
            action: {
                if projects.count == 1, let project = projects.first {
                    createInvoice(for: project)
                } else {
                    showProjectPicker = true
                }
            }
        )
    }

    private func createInvoice(for project: Project) {
        let invoice: Invoice
        if let estimate = project.estimate {
            invoice = Invoice.from(
                estimate: estimate,
                projectId: project.id,
                clientId: project.clientId,
                number: invoiceStore.nextNumber
            )
        } else {
            var blank = Invoice.createNew(number: invoiceStore.nextNumber)
            blank.projectId = project.id
            blank.clientId = project.clientId
            blank.title = project.title
            invoice = blank
        }
        invoiceStore.add(invoice)
        editingInvoice = invoice
    }

    private func emptyNote(_ text: String) -> some View {
        Text(text)
            .font(.system(size: 15))
            .foregroundColor(InvoiceTheme.secondaryText)
            .padding(18)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Color.white)
            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
    }

    private func listCard<Content: View>(@ViewBuilder content: () -> Content) -> some View {
        VStack(spacing: 0) { content() }
            .background(Color.white)
            // Same radius and shadow as the other white cards on this screen
            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Color.black.opacity(0.06), lineWidth: 0.5))
            .shadow(color: .black.opacity(0.04), radius: 8, x: 0, y: 2)
    }

    private var rowDivider: some View {
        Rectangle()
            .fill(Color(UIColor.separator))
            .frame(height: 0.5)
            .padding(.leading, 74)
    }
}

// MARK: - Client Row
struct ClientRow: View {
    let client: Client

    var body: some View {
        HStack(spacing: 14) {
            ZStack {
                Circle()
                    .fill(InvoiceTheme.tint)
                    .frame(width: 44, height: 44)
                Text(client.initials)
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundColor(AppBrand.accent)
            }
            VStack(alignment: .leading, spacing: 2) {
                Text(client.name)
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundColor(.black)
                if !client.company.isEmpty {
                    Text(client.company)
                        .font(.system(size: 13))
                        .foregroundColor(AppGray.secondary)
                } else if !client.phone.isEmpty {
                    Text(client.phone)
                        .font(.system(size: 13))
                        .foregroundColor(AppGray.secondary)
                }
            }
            Spacer()
            Image(systemName: "chevron.right")
                .font(.system(size: 14, weight: .semibold))
                .foregroundColor(AppGray.muted)
        }
        .padding(16)
        .background(Color.white)
        .cornerRadius(14)
        .shadow(color: .black.opacity(0.04), radius: 8, x: 0, y: 2)
    }
}

// MARK: - New Client Sheet
struct NewClientSheet: View {
    let client: Client?
    var onSave: (Client) -> Void
    var onDelete: (() -> Void)?
    @Environment(\.dismiss) private var dismiss

    @State private var name: String
    @State private var company: String
    @State private var email: String
    @State private var phone: String
    @State private var address: String
    @State private var referralSource: String
    @State private var showingDeleteOptions = false

    init(
        client: Client? = nil,
        onSave: @escaping (Client) -> Void,
        onDelete: (() -> Void)? = nil
    ) {
        self.client = client
        self.onSave = onSave
        self.onDelete = onDelete
        _name = State(initialValue: client?.name ?? "")
        _company = State(initialValue: client?.company ?? "")
        _email = State(initialValue: client?.email ?? "")
        _phone = State(initialValue: client?.phone ?? "")
        _address = State(initialValue: client?.address ?? "")
        _referralSource = State(initialValue: client?.referralSource ?? "")
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                navigationHeader

                ScrollView {
                    VStack(alignment: .leading, spacing: 22) {
                        card(L("Full name")) {
                            TextField(L("Name"), text: $name)
                                .font(.system(size: 15, weight: .medium))
                                .foregroundColor(AppGray.secondary)
                        }
                        card(L("Company")) {
                            TextField(L("Company name"), text: $company)
                                .font(.system(size: 15, weight: .medium))
                                .foregroundColor(AppGray.secondary)
                        }
                        card(L("Email")) {
                            TextField(L("Email address"), text: $email)
                                .keyboardType(.emailAddress)
                                .autocapitalization(.none)
                                .font(.system(size: 15, weight: .medium))
                                .foregroundColor(AppGray.secondary)
                        }
                        card(L("Phone")) {
                            TextField(L("Phone number"), text: $phone)
                                .keyboardType(.phonePad)
                                .font(.system(size: 15, weight: .medium))
                                .foregroundColor(AppGray.secondary)
                        }
                        card(L("Address")) {
                            TextField(L("Address"), text: $address)
                                .font(.system(size: 15, weight: .medium))
                                .foregroundColor(AppGray.secondary)
                        }
                        card(L("Referral source")) {
                            TextField(L("Referral source"), text: $referralSource)
                                .font(.system(size: 15, weight: .medium))
                                .foregroundColor(AppGray.secondary)
                        }

                        HapticButton(action: saveClient) {
                            Text(L("Save"))
                                .font(.system(size: 16, weight: .semibold))
                                .foregroundColor(.white)
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 15)
                                .background(AppGray.ink)
                                .clipShape(RoundedRectangle(cornerRadius: 12))
                        }
                        .buttonStyle(PlainButtonStyle())
                        .padding(.top, 4)
                        .padding(.bottom, 24)
                    }
                    .padding(20)
                }
            }
            .background(Color.white.ignoresSafeArea())
            .toolbar(.hidden, for: .navigationBar)
            .confirmationDialog(L("Client Options"), isPresented: $showingDeleteOptions) {
                HapticButton("Delete Client", role: .destructive) {
                    onDelete?()
                    dismiss()
                }
                HapticButton("Cancel", role: .cancel) {}
            }
        }
    }

    private var navigationHeader: some View {
        ZStack {
            Text(client == nil ? L("New Client") : L("Edit Client"))
                .font(.system(size: 17, weight: .semibold))
                .foregroundColor(AppGray.ink)

            HStack {
                HapticButton { dismiss() } label: {
                    Image(systemName: "xmark")
                        .font(.system(size: 18, weight: .medium))
                        .foregroundColor(AppGray.ink)
                        .frame(width: 44, height: 44)
                        .glassEffect(.clear.tint(Color.white.opacity(0.72)), in: Circle())
                }
                .buttonStyle(.plain)

                Spacer()

                HapticButton { showingDeleteOptions = true } label: {
                    Image(systemName: "ellipsis")
                        .font(.system(size: 18, weight: .semibold))
                        .foregroundColor(AppGray.ink)
                        .rotationEffect(.degrees(90))
                        .frame(width: 44, height: 44)
                        .glassEffect(.clear.tint(Color.white.opacity(0.72)), in: Circle())
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.horizontal, 20)
        .padding(.top, 20)
        .padding(.bottom, 12)
        .background(Color.white)
    }

    private func saveClient() {
        let savedClient = Client(
            id: client?.id ?? UUID(),
            organizationId: client?.organizationId,
            name: name.isEmpty ? L("Unnamed Client") : name,
            company: company,
            email: email,
            phone: phone,
            address: address,
            referralSource: referralSource
        )
        onSave(savedClient)
    }

    // Titled card with a white rounded field + stroke (matches the form/edit popups).
    @ViewBuilder
    private func card<Content: View>(
        _ title: String,
        @ViewBuilder _ content: () -> Content,
    ) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(L(title))
                .font(.system(size: 16, weight: .medium))
                .foregroundColor(AppGray.textDark)
            content()
                .padding(.horizontal, 16)
                .padding(.vertical, 14)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Color.white)
                .clipShape(RoundedRectangle(cornerRadius: 12))
                .overlay(
                    RoundedRectangle(cornerRadius: 12)
                        .strokeBorder(AppGray.border, lineWidth: 1)
                )
        }
    }
}

// MARK: - Client Picker Sheet (used from ProjectDetailView)
struct ClientPickerSheet: View {
    @State private var store = ClientStore.shared
    @State private var showNewClient = false
    var onSelect: (Client) -> Void
    @Environment(\.dismiss) private var dismiss

    private let brandBlue = AppBrand.accent

    var body: some View {
        VStack(spacing: 0) {
            RoundedRectangle(cornerRadius: 3)
                .fill(AppGray.border)
                .frame(width: 40, height: 5)
                .padding(.top, 12)
                .padding(.bottom, 20)

            HStack {
                Text(L("Select Client"))
                    .font(.system(size: 20, weight: .bold))
                Spacer()
            }
            .padding(.horizontal, 24)
            .padding(.bottom, 8)

            ScrollView {
                VStack(spacing: 0) {
                    // Existing clients
                    ForEach(store.clients) { client in
                        HapticButton(action: {
                            onSelect(client)
                            dismiss()
                        }) {
                            HStack(spacing: 14) {
                                ZStack {
                                    Circle()
                                        .fill(AppGray.pill)
                                        .frame(width: 44, height: 44)
                                    Text(client.initials)
                                        .font(.system(size: 16, weight: .medium))
                                        .foregroundColor(AppGray.secondary)
                                }
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(client.name)
                                        .font(.system(size: 16, weight: .semibold))
                                        .foregroundColor(.black)
                                    if !client.company.isEmpty {
                                        Text(client.company)
                                            .font(.system(size: 13))
                                            .foregroundColor(AppGray.secondary)
                                    } else if !client.phone.isEmpty {
                                        Text(client.phone)
                                            .font(.system(size: 13))
                                            .foregroundColor(AppGray.secondary)
                                    }
                                }
                                Spacer()
                                Image(systemName: "chevron.right")
                                    .font(.system(size: 13))
                                    .foregroundColor(AppGray.borderStrong)
                            }
                            .padding(.horizontal, 24)
                            .padding(.vertical, 14)
                        }
                        Divider().padding(.leading, 82)
                    }

                    // New Client row
                    HapticButton(action: { showNewClient = true }) {
                        HStack(spacing: 14) {
                            ZStack {
                                Circle()
                                    .fill(brandBlue.opacity(0.1))
                                    .frame(width: 44, height: 44)
                                Image(systemName: "person.fill.badge.plus")
                                    .font(.system(size: 18))
                                    .foregroundColor(brandBlue)
                            }
                            Text(L("New Client"))
                                .font(.system(size: 16, weight: .semibold))
                                .foregroundColor(brandBlue)
                            Spacer()
                        }
                        .padding(.horizontal, 24)
                        .padding(.vertical, 14)
                    }
                }
            }
        }
        .sheet(isPresented: $showNewClient) {
            NewClientSheet(onSave: { client in
                store.add(client)
                showNewClient = false
                onSelect(client)
                dismiss()
            })
            .presentationDetents([.large])
        }
        .task {
            await store.refresh()
        }
    }
}

#Preview {
    ClientsView()
}
