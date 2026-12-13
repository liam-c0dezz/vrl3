import SwiftUI
import UIKit
import MessageUI
import PDFKit

struct EstimateMediaAsset: Identifiable {
    let id: UUID
    let kind: String
    let displayName: String
    let mimeType: String?
    let data: Data

    var previewImage: UIImage? {
        if mimeType == "application/pdf" || displayName.lowercased().hasSuffix(".pdf") {
            guard let document = PDFDocument(data: data), let page = document.page(at: 0) else { return nil }
            return page.thumbnail(of: CGSize(width: 1_200, height: 1_200), for: .mediaBox)
        }
        return UIImage(data: data)
    }
}

enum OutgoingDocument {
    case estimate(Estimate)
    case invoice(Invoice)

    var title: String {
        switch self {
        case .estimate(let estimate):
            return estimate.title
        case .invoice(let invoice):
            return invoice.title.isEmpty ? L("Invoice %@", "\(invoice.invoiceNumber)") : invoice.title
        }
    }

    var number: String {
        switch self {
        case .estimate(let estimate): return estimate.estimateNumber
        case .invoice(let invoice): return invoice.invoiceNumber
        }
    }

    var kind: String {
        switch self {
        case .estimate: return L("Estimate")
        case .invoice: return L("Invoice")
        }
    }

    var formattedTotal: String {
        switch self {
        case .estimate(let estimate): return estimate.formattedTotal
        case .invoice(let invoice): return invoice.formattedTotal
        }
    }

    var fileName: String {
        "\(kind)-\(number).pdf"
    }

    func pdfData(
        client: Client?,
        renderImages: ProjectRenderImages? = nil,
        estimateMedia: [EstimateMediaAsset] = [],
        businessLogo: UIImage? = nil,
        businessDetails: BusinessProfileSettings? = nil,
        theme: DocumentTheme? = nil
    ) -> Data {
        DocumentPDFRenderer.render(
            document: self,
            client: client,
            renderImages: renderImages,
            estimateMedia: estimateMedia,
            businessLogo: businessLogo,
            businessDetails: businessDetails,
            theme: theme
        )
    }

    /// The theme this document renders with: its own frozen theme, else the
    /// workspace default (tinted by a legacy accent when one was saved).
    var resolvedTheme: DocumentTheme {
        let businessDefault = BrandingStore.shared.defaultTheme
        switch self {
        case .estimate(let estimate): return estimate.appearance.resolvedTheme(businessDefault: businessDefault)
        case .invoice(let invoice): return invoice.appearance.resolvedTheme(businessDefault: businessDefault)
        }
    }

    var appearance: DocumentAppearance? {
        switch self {
        case .estimate(let estimate): return estimate.appearance
        case .invoice(let invoice): return invoice.appearance
        }
    }

    /// The same document carrying a new appearance.
    func withAppearance(_ appearance: DocumentAppearance?) -> OutgoingDocument {
        switch self {
        case .estimate(var estimate):
            estimate.appearance = appearance
            return .estimate(estimate)
        case .invoice(var invoice):
            invoice.appearance = appearance
            return .invoice(invoice)
        }
    }
}

struct DocumentSendSheet: View {
    let document: OutgoingDocument
    let client: Client?
    var clientPortalURL: URL? = nil
    var renderImages: ProjectRenderImages? = nil
    var estimateMedia: [EstimateMediaAsset] = []
    var businessLogo: UIImage? = nil
    var businessDetails: BusinessProfileSettings? = nil
    let onSent: () -> Void
    var onEstimateSent: ((Estimate) -> Void)? = nil
    /// Called with the styled invoice once it was sent, so the caller can
    /// keep its appearance.
    var onInvoiceSent: ((Invoice) -> Void)? = nil

    @Environment(\.dismiss) private var dismiss
    @State private var activeChannel: SendChannel?
    @State private var unavailableMessage: String?
    @State private var appearance = DocumentAppearance()
    @State private var showingStylePicker = false
    @State private var branding = BrandingStore.shared
    @State private var preparedPortalURL: URL?
    @State private var isPreparing = false
    @State private var didLoadAppearance = false
    @State private var previewData = Data()
    @State private var mediaLoadFailed = false
    @State private var loadedMedia: [EstimateMediaAsset] = []
    @State private var awaitingConfirmation = false

    private var previewMedia: [EstimateMediaAsset] { estimateMedia.isEmpty ? loadedMedia : estimateMedia }

    private var styledDocument: OutgoingDocument {
        document.withAppearance(appearance)
    }

    private var previewKind: DocumentPreviewKind {
        if case .invoice = document { return .invoice }
        return .estimate
    }

    private func refreshPreview() {
        previewData = styledDocument.pdfData(
            client: client, renderImages: renderImages, estimateMedia: previewMedia,
            businessLogo: businessLogo, businessDetails: businessDetails
        )
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 10) {
                    if case .estimate = document {
                        TextField(L("Business name"), text: $appearance.businessName)
                            .textFieldStyle(.roundedBorder)
                            .onChange(of: appearance.businessName) { _, name in
                                if name.count > 120 { appearance.businessName = String(name.prefix(120)) }
                            }
                    }
                    DocumentStyleRow(theme: appearance.resolvedTheme(businessDefault: branding.defaultTheme)) {
                        showingStylePicker = true
                    }
                    Text(previewKind == .estimate
                        ? L("Your PDF and client portal use this style.")
                        : L("Your PDF uses this style."))
                        .font(.caption).foregroundColor(.secondary)
                }
                .padding(.horizontal, 4)
                .disabled(awaitingConfirmation)
                PDFDocumentView(data: previewData)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .frame(minHeight: 180)
                    .clipShape(RoundedRectangle(cornerRadius: 8))
                VStack(alignment: .leading, spacing: 8) {
                    Text(L("Recipient"))
                        .font(.system(size: 13))
                        .foregroundColor(AppGray.secondary)
                    Text(client?.name.isEmpty == false ? client!.name : L("Add the recipient in Mail or Messages"))
                        .font(.system(size: 15, weight: .medium))
                        .foregroundColor(AppGray.ink)
                    if let email = client?.email, !email.isEmpty {
                        Text(email)
                            .font(.system(size: 13))
                            .foregroundColor(AppGray.secondary)
                    }
                    if let phone = client?.phone, !phone.isEmpty {
                        Text(phone)
                            .font(.system(size: 13))
                            .foregroundColor(AppGray.secondary)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(12)
                .background(Color.white)
                .clipShape(RoundedRectangle(cornerRadius: 14))
                .shadow(color: .black.opacity(0.048), radius: 6.4, x: 0, y: 1.6)

                if awaitingConfirmation {
                    sendButton(title: L("Retry status sync"), icon: "arrow.clockwise") { finishIfSent(true) }
                } else {
                    HStack(spacing: 12) {
                        sendButton(title: L("Email"), icon: "envelope.fill") {
                            beginSending(.email)
                        }
                        sendButton(title: L("Text"), icon: "message.fill") {
                            beginSending(.text)
                        }
                    }
                }
            }
            .disabled(isPreparing || mediaLoadFailed)
            .overlay { if isPreparing { ProgressView(L("Preparing…")).padding().background(.regularMaterial, in: RoundedRectangle(cornerRadius: 12)) } }
            .padding(16)
            .background(AppGray.bgPale.ignoresSafeArea())
            .navigationTitle(L("Preview & Send"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(L("Cancel")) { dismiss() }.disabled(isPreparing)
                }
            }
        }
        .task {
            guard !didLoadAppearance else { return }
            await branding.refreshIfNeeded()
            var initial = document.appearance ?? DocumentAppearance(
                businessName: BusinessSettingsStore.shared.profile.businessName
            )
            if case .invoice(let invoice) = document, document.appearance == nil {
                initial.businessName = invoice.companyName
            }
            // Freeze the theme this document renders with, so what is sent
            // keeps its look even if the business default changes later.
            if initial.theme == nil {
                initial.theme = document.resolvedTheme
            }
            appearance = initial
            didLoadAppearance = true
            refreshPreview()
            if case .estimate(let estimate) = document,
               estimateMedia.isEmpty,
               let rawID = estimate.supabaseEstimateId, let id = UUID(uuidString: rawID) {
                isPreparing = true
                do {
                    let media = try await EstimateProposalRepository.loadMedia(estimateID: id)
                    var assets: [EstimateMediaAsset] = []
                    for record in media {
                        let data = try await EstimateProposalRepository.data(for: record)
                        assets.append(EstimateMediaAsset(id: record.id, kind: record.kind,
                            displayName: record.displayName, mimeType: record.mimeType, data: data))
                    }
                    loadedMedia = assets
                    refreshPreview()
                } catch {
                    mediaLoadFailed = true
                    unavailableMessage = L("Couldn’t load the estimate’s photos and plans. Reopen this preview to try again.")
                }
                isPreparing = false
            }
        }
        .onChange(of: appearance) { _, _ in refreshPreview() }
        .sheet(isPresented: $showingStylePicker) {
            DocumentThemePickerSheet(appearance: $appearance, kind: previewKind)
                .presentationDetents([.large])
        }
        .interactiveDismissDisabled(isPreparing)
        .sheet(item: $activeChannel) { channel in
            let payload = ComposerPayload(
                recipients: recipients(for: channel),
                subject: "\(document.kind) \(document.number) — \(document.title)",
                body: messageBody,
                attachment: styledDocument.pdfData(
                    client: client,
                    renderImages: renderImages,
                    estimateMedia: previewMedia,
                    businessLogo: businessLogo,
                    businessDetails: businessDetails
                ),
                fileName: document.fileName
            )

            switch channel {
            case .email:
                MailComposer(payload: payload) { sent in
                    activeChannel = nil
                    finishIfSent(sent)
                }
            case .text:
                MessageComposer(payload: payload) { sent in
                    activeChannel = nil
                    finishIfSent(sent)
                }
            }
        }
        .alert(
            L("Can’t send"),
            isPresented: Binding(
                get: { unavailableMessage != nil },
                set: { if !$0 { unavailableMessage = nil } }
            )
        ) {
            Button(L("OK"), role: .cancel) {}
        } message: {
            Text(unavailableMessage ?? "")
        }
    }

    private var messageBody: String {
        let recipient = client?.name.isEmpty == false ? client!.name : "there"
        let reviewSection = (preparedPortalURL ?? clientPortalURL).map {
            """

            Review, request changes, or approve it here:
            \($0.absoluteString)
            """
        } ?? ""

        return """
        Hi \(recipient),

        Attached is \(document.kind.lowercased()) for \(document.title), totaling \(document.formattedTotal).\(reviewSection)

        Please let me know if you have any questions.
        """
    }

    private func recipients(for channel: SendChannel) -> [String] {
        switch channel {
        case .email:
            guard let email = client?.email, !email.isEmpty else { return [] }
            return [email]
        case .text:
            guard let phone = client?.phone, !phone.isEmpty else { return [] }
            return [phone]
        }
    }

    private func beginSending(_ channel: SendChannel) {
        switch channel {
        case .email:
            guard MFMailComposeViewController.canSendMail() else {
                unavailableMessage = L("Mail isn’t configured on this device.")
                return
            }
        case .text:
            guard MFMessageComposeViewController.canSendText() else {
                unavailableMessage = L("Text messaging isn’t available on this device.")
                return
            }
        }

        let placement: PremiumPlacement
        switch document {
        case .estimate:
            placement = .sendEstimate
        case .invoice:
            placement = .sendInvoice
        }

        SuperwallService.performPremiumAction(
            placement,
            params: ["source": "document_composer", "channel": channel.rawValue],
            onFailure: { unavailableMessage = $0 },
            action: {
                isPreparing = true
                Task {
                    do {
                        if case .estimate(let estimate) = styledDocument {
                            preparedPortalURL = try await EstimatePortalService.createReviewURL(for: estimate)
                        }
                        activeChannel = channel
                    } catch {
                        unavailableMessage = SafeErrorMessages.data(error, action: "estimate send")
                    }
                    isPreparing = false
                }
            }
        )
    }

    private func finishIfSent(_ sent: Bool) {
        guard sent else { return }
        awaitingConfirmation = true
        isPreparing = true
        Task {
            do {
                if case .estimate = document, let url = preparedPortalURL {
                    try await EstimatePortalService.confirmSent(reviewURL: url)
                }
                if case .estimate(let estimate) = styledDocument { onEstimateSent?(estimate) }
                if case .invoice(let invoice) = styledDocument { onInvoiceSent?(invoice) }
                switch document {
                case .estimate(let estimate):
                    RetentionCenter.shared.record(.estimateSent(amount: estimate.total))
                case .invoice(let invoice):
                    RetentionCenter.shared.record(.invoiceSent(amount: invoice.total))
                }
                onSent()
                dismiss()
            } catch {
                unavailableMessage = L("Your message was sent, but the estimate status couldn’t sync. Please check your connection and refresh the project.")
            }
            isPreparing = false
        }
    }

    private func sendButton(
        title: String,
        icon: String,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            HStack(spacing: 10) {
                Image(systemName: icon)
                    .font(.system(size: 16, weight: .semibold))
                Text(title)
                    .font(.system(size: 16, weight: .semibold))
            }
            .foregroundColor(.white)
            .frame(maxWidth: .infinity)
            .frame(height: 52)
            .background(AppGray.ink)
            .clipShape(RoundedRectangle(cornerRadius: 12))
        }
        .buttonStyle(PlainButtonStyle())
    }
}

struct DocumentPDFPreviewSheet: View {
    let document: OutgoingDocument
    let client: Client?
    var renderImages: ProjectRenderImages? = nil
    var estimateMedia: [EstimateMediaAsset] = []
    var businessLogo: UIImage? = nil
    var businessDetails: BusinessProfileSettings? = nil

    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            PDFDocumentView(data: document.pdfData(
                client: client,
                renderImages: renderImages,
                estimateMedia: estimateMedia,
                businessLogo: businessLogo,
                businessDetails: businessDetails
            ))
                .ignoresSafeArea(edges: .bottom)
                .navigationTitle("\(document.kind) \(document.number)")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .confirmationAction) {
                        Button(L("Done")) { dismiss() }
                    }
                }
        }
        // The PDF reads the logo library and default theme; loading them
        // re-renders the preview with the right branding.
        .task { await BrandingStore.shared.refreshIfNeeded() }
    }
}

struct PDFDocumentView: UIViewRepresentable {
    let data: Data

    func makeUIView(context: Context) -> PDFView {
        let pdfView = PDFView()
        pdfView.autoScales = true
        pdfView.displayMode = .singlePageContinuous
        pdfView.displayDirection = .vertical
        pdfView.backgroundColor = UIColor(AppGray.bgPale)
        pdfView.document = PDFDocument(data: data)
        return pdfView
    }

    func updateUIView(_ pdfView: PDFView, context: Context) {
        if pdfView.document?.dataRepresentation() != data {
            pdfView.document = PDFDocument(data: data)
        }
    }
}

struct DocumentPagePreview: View {
    let data: Data

    private var pages: [UIImage] {
        guard let document = PDFDocument(data: data) else { return [] }
        return (0..<document.pageCount).compactMap { index in
            document.page(at: index)?.thumbnail(
                of: CGSize(width: 1_224, height: 1_584),
                for: .mediaBox
            )
        }
    }

    var body: some View {
        VStack(spacing: 18) {
            ForEach(Array(pages.enumerated()), id: \.offset) { _, page in
                Image(uiImage: page)
                    .resizable()
                    .interpolation(.high)
                    .scaledToFit()
                    .background(Color.white)
                    .clipShape(RoundedRectangle(cornerRadius: 3))
                    .overlay(
                        RoundedRectangle(cornerRadius: 3)
                            .strokeBorder(AppGray.border.opacity(0.7), lineWidth: 1)
                    )
                    .shadow(color: .black.opacity(0.08), radius: 12, x: 0, y: 5)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(L("Invoice document preview"))
    }
}

private enum SendChannel: String, Identifiable {
    case email
    case text

    var id: String { rawValue }
}

private struct ComposerPayload {
    let recipients: [String]
    let subject: String
    let body: String
    let attachment: Data
    let fileName: String
}

private struct MailComposer: UIViewControllerRepresentable {
    let payload: ComposerPayload
    let onFinish: (Bool) -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(onFinish: onFinish)
    }

    func makeUIViewController(context: Context) -> MFMailComposeViewController {
        let controller = MFMailComposeViewController()
        controller.mailComposeDelegate = context.coordinator
        controller.setToRecipients(payload.recipients)
        controller.setSubject(payload.subject)
        controller.setMessageBody(payload.body, isHTML: false)
        controller.addAttachmentData(
            payload.attachment,
            mimeType: "application/pdf",
            fileName: payload.fileName
        )
        return controller
    }

    func updateUIViewController(_ uiViewController: MFMailComposeViewController, context: Context) {}

    final class Coordinator: NSObject, MFMailComposeViewControllerDelegate {
        let onFinish: (Bool) -> Void

        init(onFinish: @escaping (Bool) -> Void) {
            self.onFinish = onFinish
        }

        func mailComposeController(
            _ controller: MFMailComposeViewController,
            didFinishWith result: MFMailComposeResult,
            error: Error?
        ) {
            controller.dismiss(animated: true) {
                self.onFinish(result == .sent && error == nil)
            }
        }
    }
}

private struct MessageComposer: UIViewControllerRepresentable {
    let payload: ComposerPayload
    let onFinish: (Bool) -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(onFinish: onFinish)
    }

    func makeUIViewController(context: Context) -> MFMessageComposeViewController {
        let controller = MFMessageComposeViewController()
        controller.messageComposeDelegate = context.coordinator
        controller.recipients = payload.recipients
        controller.subject = payload.subject
        controller.body = payload.body
        if MFMessageComposeViewController.canSendAttachments() {
            controller.addAttachmentData(
                payload.attachment,
                typeIdentifier: "com.adobe.pdf",
                filename: payload.fileName
            )
        }
        return controller
    }

    func updateUIViewController(_ uiViewController: MFMessageComposeViewController, context: Context) {}

    final class Coordinator: NSObject, MFMessageComposeViewControllerDelegate {
        let onFinish: (Bool) -> Void

        init(onFinish: @escaping (Bool) -> Void) {
            self.onFinish = onFinish
        }

        func messageComposeViewController(
            _ controller: MFMessageComposeViewController,
            didFinishWith result: MessageComposeResult
        ) {
            controller.dismiss(animated: true) {
                self.onFinish(result == .sent)
            }
        }
    }
}

private enum DocumentPDFRenderer {
    private static let pageRect = CGRect(x: 0, y: 0, width: 612, height: 792)
    private static let margin: CGFloat = 48

    static func render(
        document: OutgoingDocument,
        client: Client?,
        renderImages: ProjectRenderImages?,
        estimateMedia: [EstimateMediaAsset],
        businessLogo: UIImage?,
        businessDetails: BusinessProfileSettings?,
        theme: DocumentTheme?
    ) -> Data {
        let resolvedTheme = theme?.normalized ?? document.resolvedTheme
        // The selected library logo (sized and toggled by the theme); the
        // caller's logo is only a fallback while the library image loads.
        let logo = BrandingStore.shared.logoImage(for: resolvedTheme, fallback: businessLogo)
        let settings = BusinessSettingsStore.shared
        let details = businessDetails ?? (settings.hasLoaded ? settings.profile : nil)
        let renderer = UIGraphicsPDFRenderer(bounds: pageRect)
        return renderer.pdfData { context in
            var writer = PDFWriter(
                context: context,
                client: client,
                businessLogo: logo,
                businessDetails: details,
                theme: resolvedTheme
            )
            switch document {
            case .estimate(let estimate):
                writer.drawEstimate(estimate, media: estimateMedia)
            case .invoice(let invoice):
                writer.drawInvoice(invoice, renderImages: invoice.includeRender ? renderImages : nil)
            }
        }
    }

    private struct PDFWriter {
        let context: UIGraphicsPDFRendererContext
        let client: Client?
        let businessLogo: UIImage?
        let businessDetails: BusinessProfileSettings?
        let theme: DocumentTheme
        var y: CGFloat = margin
        var invoiceRowIndex = 0
        var estimateAppearance: EstimateAppearance?

        mutating func drawEstimate(_ estimate: Estimate, media: [EstimateMediaAsset]) {
            estimateAppearance = estimate.appearance
            beginDocument(kind: L("ESTIMATE"), number: estimate.estimateNumber, title: estimate.title)
            drawEstimateFinalTotal(estimate.total)
            drawEstimatePlan(estimate.workPlan ?? [])
            drawEstimateMedia(media)
            if theme.show.notes,
               let notes = estimate.notes?.trimmingCharacters(in: .whitespacesAndNewlines), !notes.isEmpty {
                drawEstimateTextCard(title: L("NOTES"), body: notes)
            }
            if theme.show.paymentTerms, let terms = estimate.paymentTerms, !terms.isEmpty {
                drawEstimateTextCard(title: L("PAYMENT TERMS"), body: terms)
            }
        }

        mutating func drawInvoice(_ invoice: Invoice, renderImages: ProjectRenderImages?) {
            beginInvoicePage(invoice)
            drawInvoiceBrandHeader()
            drawInvoiceSummary(invoice)
            drawInvoiceTableHeader()
            for item in invoice.items {
                drawInvoiceLineItem(item, invoice: invoice)
            }
            drawInvoiceTotals(invoice)
            drawInvoiceNotesAndPayment(invoice)
            drawInvoiceDisclaimer(invoice)
            if let renderImages {
                drawInvoiceRenderImages(renderImages, invoice: invoice)
            }
        }

        mutating func beginInvoicePage(_ invoice: Invoice, continuation: Bool = false) {
            startPage()
            y = 0
            if continuation {
                y = 42
                return
            }
            y = 54
        }

        mutating func drawInvoiceSummary(_ invoice: Invoice) {
            let top = y + 8
            let firstX = margin
            let company = invoice.companyName.trimmingCharacters(in: .whitespacesAndNewlines)
            let clientLabelY = company.isEmpty ? top : top + 22
            let clientNameY = clientLabelY + 22
            let clientDetailsY = clientNameY + 21
            if company.isEmpty {
                drawLabel(L("CLIENT"), x: firstX, y: top, width: 220)
            } else {
                drawLabel(company, x: firstX, y: top, width: 245)
                drawLabel(L("CLIENT"), x: firstX, y: clientLabelY, width: 220)
            }
            if let client {
                draw(client.name.isEmpty ? L("Client") : client.name, in: CGRect(x: firstX, y: clientNameY, width: 230, height: 18), size: 11.5, weight: .semibold)
                let details = [client.company, client.address].filter { !$0.isEmpty }
                draw(details.joined(separator: "\n"), in: CGRect(x: firstX, y: clientDetailsY, width: 235, height: 38), size: 9.5, color: .secondaryLabel)
            } else {
                draw(L("Client not selected"), in: CGRect(x: firstX, y: clientNameY, width: 230, height: 18), size: 10.5, color: .secondaryLabel)
            }

            let titleY = company.isEmpty ? top + 84 : top + 106
            draw(invoice.title.isEmpty ? L("Project") : invoice.title, in: CGRect(x: firstX, y: titleY, width: 245, height: 28), size: 15, weight: .semibold)

            let metaX: CGFloat = 310
            let metaWidth: CGFloat = 260
            let metaInk = drawBand(CGRect(x: metaX, y: top, width: metaWidth, height: 31), strong: true)
            draw(L("INVOICE #%@", "\(invoice.invoiceNumber)"), in: CGRect(x: metaX + 10, y: top + 9, width: metaWidth - 20, height: 15), size: 8.5, weight: .bold, color: metaInk)
            draw(L("Issued"), in: CGRect(x: metaX + 10, y: top + 44, width: 70, height: 16), size: 8.5, color: .secondaryLabel)
            draw(formattedDate(invoice.createdAt), in: CGRect(x: metaX + 105, y: top + 44, width: 145, height: 16), size: 8.5, alignment: .right)
            drawThinRule(from: CGPoint(x: metaX, y: top + 67), to: CGPoint(x: metaX + metaWidth, y: top + 67))
            draw(L("Due"), in: CGRect(x: metaX + 10, y: top + 77, width: 70, height: 16), size: 8.5, color: .secondaryLabel)
            let due = invoice.dueAt.map(formattedDate) ?? invoice.dueDate
            draw(due, in: CGRect(x: metaX + 105, y: top + 77, width: 145, height: 16), size: 8.5, alignment: .right)

            y = top + (company.isEmpty ? 120 : 142)
        }

        mutating func drawInvoiceNotesAndPayment(_ invoice: Invoice) {
            let hasNotes = theme.show.notes && !InvoiceRichText.isEmpty(invoice.description)
            let hasPayment = theme.show.paymentTerms && !invoice.paymentMethods.isEmpty
            guard hasNotes || hasPayment else { return }

            let gap: CGFloat = 12
            let boxWidth = (pageRect.width - margin * 2 - gap) / 2
            var notesSource: NSMutableAttributedString?
            var notesBodyHeight: CGFloat = 0
            if hasNotes {
                let source = NSMutableAttributedString(attributedString: InvoiceRichText.attributedString(from: invoice.description, fontSize: 10.5))
                source.addAttribute(
                    .foregroundColor,
                    value: UIColor(red: 0.24, green: 0.26, blue: 0.29, alpha: 1),
                    range: NSRange(location: 0, length: source.length)
                )
                let measured = source.boundingRect(
                    with: CGSize(width: boxWidth - 20, height: 130),
                    options: [.usesLineFragmentOrigin, .usesFontLeading],
                    context: nil
                )
                notesBodyHeight = min(ceil(measured.height), 120)
                notesSource = source
            }

            let paymentBodyHeight = hasPayment ? CGFloat(invoice.paymentMethods.count * 15) : 0
            let boxHeight = max(48, max(notesBodyHeight, paymentBodyHeight) + 32)
            ensureInvoiceSpace(boxHeight + 18, invoice: invoice)
            let boxY = y + 8

            if let notesSource {
                let box = CGRect(x: margin, y: boxY, width: boxWidth, height: boxHeight)
                fillCard(box, base: UIColor(white: 0.97, alpha: 1))
                draw(L("NOTES"), in: CGRect(x: box.minX + 10, y: box.minY + 9, width: 120, height: 16), size: 9.5, weight: .bold, color: .secondaryLabel)
                notesSource.draw(
                    with: CGRect(x: box.minX + 10, y: box.minY + 26, width: box.width - 20, height: box.height - 30),
                    options: [.usesLineFragmentOrigin, .usesFontLeading],
                    context: nil
                )
            }

            if hasPayment {
                let boxX = hasNotes ? margin + boxWidth + gap : margin
                let box = CGRect(x: boxX, y: boxY, width: boxWidth, height: boxHeight)
                fillCard(box, base: UIColor(white: 0.97, alpha: 1))
                let body = invoice.paymentMethods.map { method in
                    method.details.isEmpty ? method.name : "\(method.name)  |  \(method.details)"
                }.joined(separator: "\n")
                draw(L("PAYMENT METHODS"), in: CGRect(x: box.minX + 10, y: box.minY + 9, width: 160, height: 16), size: 9.5, weight: .bold, color: .secondaryLabel)
                draw(body, in: CGRect(x: box.minX + 10, y: box.minY + 26, width: box.width - 20, height: box.height - 30), size: 9.2, color: .secondaryLabel)
            }

            y = boxY + boxHeight + 10 * theme.spacing
        }

        mutating func drawInvoiceDescription(_ invoice: Invoice) {
            guard !InvoiceRichText.isEmpty(invoice.description) else { return }
            ensureInvoiceSpace(96, invoice: invoice)
            let source = NSMutableAttributedString(attributedString: InvoiceRichText.attributedString(from: invoice.description, fontSize: 10.5))
            let fullRange = NSRange(location: 0, length: source.length)
            source.addAttribute(.foregroundColor, value: UIColor(red: 0.24, green: 0.26, blue: 0.29, alpha: 1), range: fullRange)
            let availableWidth: CGFloat = 260
            let measured = source.boundingRect(
                with: CGSize(width: availableWidth, height: 130),
                options: [.usesLineFragmentOrigin, .usesFontLeading],
                context: nil
            )
            let height = min(ceil(measured.height), 120)
            let box = CGRect(x: margin, y: y + 8, width: availableWidth, height: height + 32)
            context.cgContext.setFillColor(UIColor(white: 0.97, alpha: 1).cgColor)
            context.cgContext.fill(box)
            draw(L("NOTES"), in: CGRect(x: box.minX + 10, y: box.minY + 9, width: 120, height: 16), size: 9.5, weight: .bold, color: .secondaryLabel)
            source.draw(
                with: CGRect(x: box.minX + 10, y: box.minY + 26, width: availableWidth - 20, height: height),
                options: [.usesLineFragmentOrigin, .usesFontLeading],
                context: nil
            )
            y = box.maxY + 10
        }

        mutating func drawInvoicePaymentMethods(_ invoice: Invoice) {
            guard !invoice.paymentMethods.isEmpty else { return }
            ensureInvoiceSpace(72, invoice: invoice)
            let body = invoice.paymentMethods.map { method in
                method.details.isEmpty ? method.name : "\(method.name)  |  \(method.details)"
            }.joined(separator: "\n")
            let height = max(48, CGFloat(invoice.paymentMethods.count * 15 + 31))
            let box = CGRect(x: margin, y: y, width: 260, height: height)
            context.cgContext.setFillColor(UIColor(white: 0.97, alpha: 1).cgColor)
            context.cgContext.fill(box)
            draw(L("PAYMENT METHODS"), in: CGRect(x: box.minX + 10, y: box.minY + 9, width: 160, height: 16), size: 9.5, weight: .bold, color: .secondaryLabel)
            draw(body, in: CGRect(x: box.minX + 10, y: box.minY + 26, width: box.width - 20, height: box.height - 30), size: 9.2, color: .secondaryLabel)
            y = box.maxY + 10
        }

        mutating func drawInvoiceAttachments(_ invoice: Invoice) {
            guard !invoice.attachments.isEmpty else { return }
            ensureInvoiceSpace(52, invoice: invoice)
            draw(L("ATTACHMENTS"), in: CGRect(x: margin, y: y, width: 120, height: 16), size: 9.5, weight: .bold, color: .secondaryLabel)
            draw(invoice.attachments.joined(separator: ", "), in: CGRect(x: margin, y: y + 18, width: pageRect.width - margin * 2, height: 32), size: 9, color: .secondaryLabel)
            y += 52
        }

        mutating func drawInvoiceDisclaimer(_ invoice: Invoice) {
            guard !invoice.disclaimer.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
            ensureInvoiceSpace(82, invoice: invoice)
            let box = CGRect(x: margin, y: y, width: pageRect.width - margin * 2, height: 72)
            fillCard(box, base: UIColor(white: 0.97, alpha: 1))
            draw(L("DISCLAIMER"), in: CGRect(x: box.minX + 10, y: box.minY + 9, width: 140, height: 16), size: 9.5, weight: .bold, color: .secondaryLabel)
            draw(invoice.disclaimer, in: CGRect(x: box.minX + 10, y: box.minY + 27, width: box.width - 20, height: 38), size: 9.5, color: .secondaryLabel)
            y = box.maxY + 10
        }

        mutating func drawInvoiceRenderImages(_ images: ProjectRenderImages, invoice: Invoice) {
            ensureInvoiceSpace(215, invoice: invoice)
            y += 22
            drawSectionHeading(L("PROJECT VISUALIZATION"))

            let gap: CGFloat = 12
            let width = (pageRect.width - (margin * 2) - gap) / 2
            let imageHeight: CGFloat = 158
            let beforeRect = CGRect(x: margin, y: y, width: width, height: imageHeight)
            let afterRect = CGRect(x: margin + width + gap, y: y, width: width, height: imageHeight)
            drawImageCard(images.before, in: beforeRect, label: L("BEFORE"))
            drawImageCard(images.after, in: afterRect, label: L("AFTER"))
            y = beforeRect.maxY + 22
        }

        mutating func drawInvoiceTableHeader() {
            let rect = CGRect(x: margin, y: y, width: pageRect.width - (margin * 2), height: 31)
            let ink = drawBand(rect, strong: false)
            draw(L("DESCRIPTION"), in: CGRect(x: margin + 10, y: y + 9, width: 250, height: 15), size: 8.5, weight: .bold, color: ink)
            draw(L("QTY"), in: CGRect(x: 315, y: y + 9, width: 44, height: 15), size: 8.5, weight: .bold, color: ink, alignment: .right)
            draw(L("UNIT PRICE"), in: CGRect(x: 365, y: y + 9, width: 82, height: 15), size: 8.5, weight: .bold, color: ink, alignment: .right)
            draw(L("TOTAL"), in: CGRect(x: 452, y: y + 9, width: 105, height: 15), size: 8.5, weight: .bold, color: ink, alignment: .right)
            y = rect.maxY + 3
        }

        mutating func drawInvoiceLineItem(_ item: InvoiceLineItem, invoice: Invoice) {
            let titleHeight = max(17, ceil((item.title as NSString).boundingRect(
                with: CGSize(width: 245, height: 40),
                options: [.usesLineFragmentOrigin, .usesFontLeading],
                attributes: [.font: theme.uiFont(size: 10.5, weight: .semibold)],
                context: nil
            ).height))
            let rowHeight = max(42 * theme.spacing, titleHeight + 22)
            if y + rowHeight > pageRect.height - margin {
                beginInvoicePage(invoice, continuation: true)
                drawInvoiceTableHeader()
            }

            if invoiceRowIndex.isMultiple(of: 2) == false, theme.template != .minimal {
                let zebra = theme.template == .modern ? theme.brandTintUIColor : UIColor(white: 0.965, alpha: 1)
                context.cgContext.setFillColor(zebra.cgColor)
                context.cgContext.fill(CGRect(x: margin, y: y, width: pageRect.width - margin * 2, height: rowHeight))
            }

            draw(item.title, in: CGRect(x: margin + 10, y: y + 9, width: 248, height: titleHeight + 2), size: 10.5, weight: .medium)
            draw(item.unit, in: CGRect(x: margin + 10, y: y + titleHeight + 11, width: 150, height: 14), size: 8.5, color: .secondaryLabel)
            draw(quantity(item.quantity), in: CGRect(x: 315, y: y + 14, width: 44, height: 17), size: 10, alignment: .right)
            draw(currency(item.unitPrice), in: CGRect(x: 365, y: y + 14, width: 82, height: 17), size: 10, alignment: .right)
            draw(currency(item.total), in: CGRect(x: 452, y: y + 14, width: 105, height: 17), size: 10, weight: .semibold, alignment: .right)
            y += rowHeight
            context.cgContext.setStrokeColor(UIColor.systemGray5.cgColor)
            context.cgContext.move(to: CGPoint(x: margin, y: y))
            context.cgContext.addLine(to: CGPoint(x: pageRect.width - margin, y: y))
            context.cgContext.strokePath()
            invoiceRowIndex += 1
        }

        mutating func drawInvoiceTotals(_ invoice: Invoice) {
            let adjustmentRows = (invoice.discountAmount > 0 ? 1 : 0) + (invoice.taxAmount > 0 ? 1 : 0)
            let height = CGFloat(80 + (adjustmentRows * 22))
            ensureInvoiceSpace(height + 26, invoice: invoice)
            y += 14
            var rowY = y
            drawInvoiceAmountRow(L("Subtotal"), value: invoice.formattedSubtotal, y: rowY)
            rowY += 22
            if invoice.discountAmount > 0 {
                drawInvoiceAmountRow(L("Discount"), value: "−\(currency(invoice.discountAmount))", y: rowY)
                rowY += 22
            }
            if invoice.taxAmount > 0 {
                drawInvoiceAmountRow(L("Tax (%@)", "\(percentage(invoice.taxPercent))"), value: currency(invoice.taxAmount), y: rowY)
                rowY += 22
            }
            context.cgContext.setStrokeColor(UIColor.systemGray4.cgColor)
            context.cgContext.setLineWidth(1)
            context.cgContext.move(to: CGPoint(x: 340, y: rowY + 2))
            context.cgContext.addLine(to: CGPoint(x: 552, y: rowY + 2))
            context.cgContext.strokePath()
            rowY += 13
            drawInvoiceAmountRow(L("TOTAL"), value: invoice.formattedTotal, y: rowY, bold: true)
            y = rowY + (theme.template == .modern ? 30 : 24)
        }

        mutating func drawInvoiceTerms(_ terms: String, invoice: Invoice) {
            ensureInvoiceSpace(90, invoice: invoice)
            y += 24
            drawSectionHeading(L("TERMS & CONDITIONS"))
            let bodyRect = CGRect(x: margin, y: y, width: pageRect.width - (margin * 2), height: min(72, pageRect.height - margin - y))
            draw(terms, in: bodyRect, size: 9.5, color: UIColor(red: 0.28, green: 0.30, blue: 0.33, alpha: 1))
            y = bodyRect.maxY
        }

        mutating func ensureInvoiceSpace(_ height: CGFloat, invoice: Invoice) {
            guard y + height > pageRect.height - margin else { return }
            beginInvoicePage(invoice, continuation: true)
        }

        func drawInvoiceAmountRow(_ label: String, value: String, y: CGFloat, bold: Bool = false) {
            draw(label, in: CGRect(x: 340, y: y, width: 100, height: 18), size: bold ? 12 : 10, weight: bold ? .bold : .regular, color: bold ? .label : .secondaryLabel)
            let totalSize: CGFloat = theme.template == .modern ? 16 : 13
            draw(value, in: CGRect(x: 444, y: bold && theme.template == .modern ? y - 3 : y, width: 108, height: bold ? 24 : 18), size: bold ? totalSize : 10, weight: bold ? .bold : .semibold, color: bold && theme.template == .modern ? brand : .label, alignment: .right)
        }

        func drawLabel(_ text: String, x: CGFloat, y: CGFloat, width: CGFloat) {
            draw(text, in: CGRect(x: x, y: y, width: width, height: 15), size: 8.5, weight: .bold, color: brand)
        }

        /// Brand color from the resolved document theme.
        var brand: UIColor { theme.brandUIColor }
        var accent: UIColor { theme.accentUIColor }

        /// Neutral fill for classic cards; modern tints them with the brand,
        /// minimal outlines them with a hairline.
        func fillCard(_ rect: CGRect, base: UIColor = UIColor(white: 0.965, alpha: 1)) {
            switch theme.template {
            case .classic:
                fillRoundedRect(rect, color: base, radius: theme.radius)
            case .modern:
                fillRoundedRect(rect, color: theme.brandTintUIColor, radius: theme.radius)
            case .minimal:
                UIColor.systemGray4.setStroke()
                let path = UIBezierPath(rect: rect.insetBy(dx: 0.3, dy: 0.3))
                path.lineWidth = 0.6
                path.stroke()
            }
        }

        /// Draws a header band (invoice number band or table head) in the
        /// template's style and returns the text color to use on it.
        func drawBand(_ rect: CGRect, strong: Bool) -> UIColor {
            switch theme.template {
            case .classic:
                context.cgContext.setFillColor(brand.cgColor)
                context.cgContext.fill(rect)
                return theme.brandInkUIColor
            case .modern:
                if strong {
                    fillRoundedRect(rect, color: brand, radius: theme.radius)
                    return theme.brandInkUIColor
                }
                fillRoundedRect(rect, color: theme.brandTintUIColor, radius: theme.radius)
                return brand
            case .minimal:
                context.cgContext.setStrokeColor(brand.cgColor)
                context.cgContext.setLineWidth(0.8)
                context.cgContext.move(to: CGPoint(x: rect.minX, y: rect.maxY - 0.4))
                context.cgContext.addLine(to: CGPoint(x: rect.maxX, y: rect.maxY - 0.4))
                context.cgContext.strokePath()
                return brand
            }
        }

        /// Starts a page and draws the per-page chrome: the modern brand bar
        /// and the footer text.
        mutating func startPage() {
            context.beginPage()
            if theme.template == .modern {
                context.cgContext.setFillColor(brand.cgColor)
                context.cgContext.fill(CGRect(x: 0, y: 0, width: 4, height: pageRect.height))
            }
            let footer = theme.footerText.trimmingCharacters(in: .whitespacesAndNewlines)
            if theme.show.footer, !footer.isEmpty {
                draw(
                    footer,
                    in: CGRect(x: margin, y: pageRect.height - 36, width: pageRect.width - margin * 2, height: 26),
                    size: 8,
                    color: .secondaryLabel,
                    alignment: .center
                )
            }
        }

        /// Phone, email, website and license from Business settings, when the
        /// theme shows business contact details.
        func businessContactLines() -> [String] {
            guard theme.show.businessContact, let details = businessDetails else { return [] }
            var lines = [details.phone, details.email, details.website]
                .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
                .filter { !$0.isEmpty }
            let license = details.licenseNumber.trimmingCharacters(in: .whitespacesAndNewlines)
            if !license.isEmpty { lines.append("\(L("License #")) \(license)") }
            return lines
        }

        /// Left-aligned logo rect, at most 200pt wide and `logoSize` tall.
        func logoRect(for image: UIImage, top: CGFloat) -> CGRect {
            let fitted = aspectFitRect(
                imageSize: image.size,
                in: CGRect(x: margin, y: top, width: 200, height: theme.logoHeight)
            )
            return CGRect(x: margin, y: top + (theme.logoHeight - fitted.height) / 2, width: fitted.width, height: fitted.height)
        }

        /// Invoice letterhead: logo on the left, business contact on the right.
        mutating func drawInvoiceBrandHeader() {
            let contact = businessContactLines()
            guard businessLogo != nil || !contact.isEmpty else { return }
            let top: CGFloat = 40
            var bottom = top
            if let businessLogo {
                businessLogo.draw(in: logoRect(for: businessLogo, top: top))
                bottom = max(bottom, top + theme.logoHeight)
            }
            if !contact.isEmpty {
                let height = CGFloat(contact.count) * 12.5
                draw(
                    contact.joined(separator: "\n"),
                    in: CGRect(x: pageRect.width - margin - 250, y: top, width: 250, height: height + 4),
                    size: 8.5,
                    color: .secondaryLabel,
                    alignment: .right
                )
                bottom = max(bottom, top + height)
            }
            y = bottom + 14 * theme.spacing
        }

        mutating func drawSectionHeading(_ text: String) {
            draw(text, in: CGRect(x: margin, y: y, width: 270, height: 16), size: 9.5, weight: .bold, color: brand)
            y += 18
            context.cgContext.setStrokeColor(brand.cgColor)
            context.cgContext.setLineWidth(1.2)
            context.cgContext.move(to: CGPoint(x: margin, y: y))
            context.cgContext.addLine(to: CGPoint(x: pageRect.width - margin, y: y))
            context.cgContext.strokePath()
            y += 10
        }

        mutating func drawDocumentRule() {
            context.cgContext.setStrokeColor(UIColor.systemGray3.cgColor)
            context.cgContext.setLineWidth(0.65)
            context.cgContext.move(to: CGPoint(x: margin, y: y))
            context.cgContext.addLine(to: CGPoint(x: pageRect.width - margin, y: y))
            context.cgContext.strokePath()
            y += 10
        }

        func drawThinRule(from start: CGPoint, to end: CGPoint) {
            context.cgContext.setStrokeColor(UIColor.systemGray4.cgColor)
            context.cgContext.setLineWidth(0.6)
            context.cgContext.move(to: start)
            context.cgContext.addLine(to: end)
            context.cgContext.strokePath()
        }

        func fillRoundedRect(_ rect: CGRect, color: UIColor, radius: CGFloat) {
            color.setFill()
            UIBezierPath(roundedRect: rect, cornerRadius: radius).fill()
        }

        func drawImageCard(_ image: UIImage, in rect: CGRect, label: String) {
            context.cgContext.saveGState()
            UIBezierPath(roundedRect: rect, cornerRadius: 3).addClip()
            UIColor.systemGray6.setFill()
            UIRectFill(rect)
            image.draw(in: aspectFillRect(imageSize: image.size, in: rect))
            context.cgContext.restoreGState()

            let labelRect = CGRect(x: rect.minX + 9, y: rect.maxY - 29, width: 58, height: 20)
            context.cgContext.setShadow(offset: CGSize(width: 0, height: 1), blur: 2, color: UIColor.black.withAlphaComponent(0.12).cgColor)
            fillRoundedRect(labelRect, color: UIColor.white, radius: 3)
            context.cgContext.setShadow(offset: .zero, blur: 0, color: nil)
            context.cgContext.setStrokeColor(UIColor.systemGray4.cgColor)
            context.cgContext.setLineWidth(0.6)
            UIBezierPath(roundedRect: labelRect, cornerRadius: 3).stroke()
            draw(label, in: CGRect(x: labelRect.minX, y: labelRect.minY + 5.5, width: labelRect.width, height: 11), size: 7.5, weight: .bold, color: brand, alignment: .center)
        }

        func formattedDate(_ date: Date) -> String {
            let formatter = DateFormatter()
            formatter.locale = appLocale
            formatter.dateStyle = .medium
            return formatter.string(from: date)
        }

        mutating func beginDocument(kind: String, number: String, title: String) {
            startPage()
            y = margin
            if let businessLogo {
                businessLogo.draw(in: logoRect(for: businessLogo, top: y))
                y += theme.logoHeight + 12 * theme.spacing
            }
            if let name = estimateAppearance?.businessName.trimmingCharacters(in: .whitespacesAndNewlines), !name.isEmpty {
                drawText(name, size: 14, weight: .semibold)
            }
            let contact = businessContactLines()
            if !contact.isEmpty {
                drawText(contact.joined(separator: "  ·  "), size: 9.5, color: .secondaryLabel, top: 2)
            }
            if estimateAppearance?.businessName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false || !contact.isEmpty {
                y += 12 * theme.spacing
            }
            drawText(kind, size: 12, weight: .semibold, color: brand)
            drawText(title.isEmpty ? kind.capitalized : title, size: 24, weight: .bold, top: 8)
            drawText(number, size: 12, color: .secondaryLabel, top: 6)

            if let client {
                y += 18
                drawText(L("BILL TO"), size: 10, weight: .semibold, color: .secondaryLabel)
                drawText(client.name, size: 13, weight: .semibold, top: 5)
                if !client.company.isEmpty { drawText(client.company, size: 11, color: .secondaryLabel, top: 3) }
                if !client.email.isEmpty { drawText(client.email, size: 11, color: .secondaryLabel, top: 3) }
                if !client.phone.isEmpty { drawText(client.phone, size: 11, color: .secondaryLabel, top: 3) }
            }

            y += 18
            drawRule()
        }

        mutating func drawEstimateSectionTitle(_ title: String) {
            ensureSpace(40)
            y += 8 * theme.spacing
            draw(title, in: CGRect(x: margin, y: y, width: 220, height: 18), size: 10, weight: .bold, color: brand)
            y += 22
            context.cgContext.setStrokeColor(brand.cgColor)
            context.cgContext.setLineWidth(1.1)
            context.cgContext.move(to: CGPoint(x: margin, y: y))
            context.cgContext.addLine(to: CGPoint(x: pageRect.width - margin, y: y))
            context.cgContext.strokePath()
            y += 13 * theme.spacing
        }

        mutating func drawEstimateFinalTotal(_ total: Double) {
            drawEstimateSectionTitle(L("ESTIMATE TOTAL"))
            ensureSpace(78)
            let card = CGRect(x: margin, y: y, width: pageRect.width - (margin * 2), height: 70)
            fillCard(card)
            draw(
                L("Final estimate"),
                in: CGRect(x: card.minX + 16, y: card.minY + 15, width: 180, height: 18),
                size: 10.5,
                weight: .semibold,
                color: UIColor.secondaryLabel
            )
            draw(
                currency(total),
                in: CGRect(x: card.minX + 190, y: card.minY + (theme.template == .modern ? 9 : 13), width: card.width - 206, height: 34),
                size: theme.template == .modern ? 26 : 22,
                weight: .bold,
                color: theme.template == .modern ? brand : .label,
                alignment: .right
            )
            draw(
                L("The project plan, notes, and supporting visuals are included below."),
                in: CGRect(x: card.minX + 16, y: card.minY + 42, width: card.width - 32, height: 16),
                size: 9.5,
                color: UIColor.secondaryLabel
            )
            y = card.maxY + 14 * theme.spacing
        }

        mutating func drawEstimatePlan(_ sections: [EstimatePlanSection]) {
            guard !sections.isEmpty else { return }
            drawEstimateSectionTitle(L("PROJECT PLAN"))

            for (index, section) in sections.enumerated() {
                let title = section.title.trimmingCharacters(in: .whitespacesAndNewlines)
                let steps = section.steps
                    .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
                    .filter { !$0.isEmpty }
                guard !title.isEmpty, !steps.isEmpty else { continue }

                let titleHeight = measuredTextHeight(title, width: pageRect.width - (margin * 2) - 38, size: 13, weight: .semibold)
                let stepHeights = steps.map {
                    measuredTextHeight($0, width: pageRect.width - (margin * 2) - 48, size: 10.5, weight: .regular)
                }
                let cardHeight = 20 + titleHeight + stepHeights.reduce(0) { $0 + max(18, $1) + 10 } + 12

                if cardHeight <= pageRect.height - (margin * 2) {
                    ensureSpace(cardHeight + 12)
                    let card = CGRect(x: margin, y: y, width: pageRect.width - (margin * 2), height: cardHeight)
                    fillCard(card)
                    draw(
                        "\(index + 1).  \(title)",
                        in: CGRect(x: card.minX + 16, y: card.minY + 14, width: card.width - 32, height: titleHeight + 3),
                        size: 13,
                        weight: .semibold
                    )
                    var stepY = card.minY + 20 + titleHeight
                    for (step, height) in zip(steps, stepHeights) {
                        draw("•", in: CGRect(x: card.minX + 17, y: stepY, width: 12, height: 18), size: 11, weight: .bold, color: accent)
                        draw(step, in: CGRect(x: card.minX + 34, y: stepY, width: card.width - 50, height: height + 3), size: 10.5, color: UIColor(red: 0.18, green: 0.19, blue: 0.22, alpha: 1))
                        stepY += max(18, height) + 10
                    }
                    y = card.maxY + 12 * theme.spacing
                } else {
                    drawLongEstimatePlanSection(number: index + 1, title: title, steps: steps)
                }
            }
        }

        mutating func drawLongEstimatePlanSection(number: Int, title: String, steps: [String]) {
            let titleHeight = measuredTextHeight(title, width: pageRect.width - (margin * 2) - 32, size: 13, weight: .semibold)
            ensureSpace(titleHeight + 38)
            let header = CGRect(x: margin, y: y, width: pageRect.width - (margin * 2), height: titleHeight + 26)
            fillCard(header)
            draw("\(number).  \(title)", in: header.insetBy(dx: 16, dy: 12), size: 13, weight: .semibold)
            y = header.maxY + 4

            for step in steps {
                let height = measuredTextHeight(step, width: pageRect.width - (margin * 2) - 48, size: 10.5, weight: .regular)
                ensureSpace(height + 18)
                let row = CGRect(x: margin, y: y, width: pageRect.width - (margin * 2), height: height + 14)
                if theme.template != .minimal {
                    context.cgContext.setFillColor(UIColor(white: 0.98, alpha: 1).cgColor)
                    context.cgContext.fill(row)
                }
                draw("•", in: CGRect(x: row.minX + 17, y: row.minY + 7, width: 12, height: 18), size: 11, weight: .bold, color: accent)
                draw(step, in: CGRect(x: row.minX + 34, y: row.minY + 7, width: row.width - 50, height: height + 3), size: 10.5, color: UIColor(red: 0.18, green: 0.19, blue: 0.22, alpha: 1))
                y = row.maxY + 4
            }
            y += 8
        }

        mutating func drawEstimateMedia(_ media: [EstimateMediaAsset]) {
            let visible = media.compactMap { asset -> (EstimateMediaAsset, UIImage)? in
                guard let image = asset.previewImage else { return nil }
                return (asset, image)
            }
            guard !visible.isEmpty else { return }

            // Keep the heading with at least the first visual instead of
            // stranding it at the bottom of the previous page.
            ensureSpace(250)
            drawEstimateSectionTitle(L("PHOTOS & PLANS"))
            let gap: CGFloat = 12
            let width = (pageRect.width - (margin * 2) - gap) / 2
            let imageHeight: CGFloat = 166
            let rowHeight: CGFloat = 204

            for rowStart in stride(from: 0, to: visible.count, by: 2) {
                ensureSpace(rowHeight)
                for column in 0..<2 where rowStart + column < visible.count {
                    let (asset, image) = visible[rowStart + column]
                    let x = margin + CGFloat(column) * (width + gap)
                    let imageRect = CGRect(x: x, y: y, width: width, height: imageHeight)
                    fillRoundedRect(imageRect, color: UIColor.systemGray6, radius: 4)
                    context.cgContext.saveGState()
                    UIBezierPath(roundedRect: imageRect, cornerRadius: 4).addClip()
                    image.draw(in: aspectFitRect(imageSize: image.size, in: imageRect.insetBy(dx: 4, dy: 4)))
                    context.cgContext.restoreGState()
                    let kind = asset.kind == "floorplan" ? L("FLOOR PLAN") : L(asset.kind.uppercased())
                    draw(kind, in: CGRect(x: x, y: imageRect.maxY + 7, width: width, height: 12), size: 8, weight: .bold, color: brand)
                    draw(asset.displayName, in: CGRect(x: x, y: imageRect.maxY + 20, width: width, height: 15), size: 9, color: .secondaryLabel)
                }
                y += rowHeight
            }
        }

        mutating func drawEstimateTextCard(title: String, body: String) {
            let cleanBody = body.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !cleanBody.isEmpty else { return }
            let paragraphs = cleanBody.components(separatedBy: .newlines)
                .filter { !$0.trimmingCharacters(in: .whitespaces).isEmpty }
            if let first = paragraphs.first {
                let firstHeight = measuredTextHeight(first, width: pageRect.width - (margin * 2) - 28, size: 10.5, weight: .regular)
                ensureSpace(firstHeight + 78)
            }
            drawEstimateSectionTitle(title)
            for paragraph in paragraphs {
                let height = measuredTextHeight(paragraph, width: pageRect.width - (margin * 2) - 28, size: 10.5, weight: .regular)
                ensureSpace(height + 26)
                let box = CGRect(x: margin, y: y, width: pageRect.width - (margin * 2), height: height + 22)
                fillCard(box, base: UIColor(white: 0.97, alpha: 1))
                draw(paragraph, in: box.insetBy(dx: 14, dy: 10), size: 10.5, color: UIColor(red: 0.22, green: 0.23, blue: 0.26, alpha: 1))
                y = box.maxY + 8 * theme.spacing
            }
        }

        func measuredTextHeight(_ text: String, width: CGFloat, size: CGFloat, weight: UIFont.Weight) -> CGFloat {
            ceil((text as NSString).boundingRect(
                with: CGSize(width: width, height: .greatestFiniteMagnitude),
                options: [.usesLineFragmentOrigin, .usesFontLeading],
                attributes: [.font: theme.uiFont(size: size, weight: weight)],
                context: nil
            ).height)
        }

        mutating func drawRenderImages(_ images: ProjectRenderImages) {
            ensureSpace(220)
            drawText(L("PROJECT VISUALIZATION"), size: 10, weight: .semibold, color: .secondaryLabel)
            let gap: CGFloat = 12
            let width = (pageRect.width - (margin * 2) - gap) / 2
            let imageHeight: CGFloat = 150
            let beforeRect = CGRect(x: margin, y: y + 8, width: width, height: imageHeight)
            let afterRect = CGRect(x: margin + width + gap, y: y + 8, width: width, height: imageHeight)

            UIColor.systemGray6.setFill()
            UIBezierPath(roundedRect: beforeRect, cornerRadius: 8).fill()
            UIBezierPath(roundedRect: afterRect, cornerRadius: 8).fill()
            images.before.draw(in: aspectFitRect(imageSize: images.before.size, in: beforeRect.insetBy(dx: 4, dy: 4)))
            images.after.draw(in: aspectFitRect(imageSize: images.after.size, in: afterRect.insetBy(dx: 4, dy: 4)))

            draw(L("BEFORE"), in: CGRect(x: beforeRect.minX, y: beforeRect.maxY + 5, width: width, height: 16), size: 9, weight: .semibold, color: .secondaryLabel)
            draw(L("AFTER"), in: CGRect(x: afterRect.minX, y: afterRect.maxY + 5, width: width, height: 16), size: 9, weight: .semibold, color: .secondaryLabel)
            y = beforeRect.maxY + 32
            drawRule(color: UIColor.systemGray5)
        }

        mutating func drawLineItem(title: String, detail: String, total: String) {
            ensureSpace(52)
            let titleRect = CGRect(x: margin, y: y, width: 360, height: 20)
            draw(title, in: titleRect, size: 11, weight: .medium)
            let totalRect = CGRect(x: pageRect.width - margin - 100, y: y, width: 100, height: 20)
            draw(total, in: totalRect, size: 11, weight: .semibold, alignment: .right)
            y += 19
            drawText(detail, size: 9, color: .secondaryLabel)
            y += 9
            drawRule(color: UIColor.systemGray5)
        }

        mutating func drawTotals(
            subtotal: Double,
            adjustments: [(String, Double)],
            total: Double
        ) {
            ensureSpace(130)
            y += 10
            drawAmountRow(L("Subtotal"), amount: subtotal)
            for (label, amount) in adjustments where abs(amount) > 0.005 {
                drawAmountRow(label, amount: amount)
            }
            y += 4
            drawRule()
            y += 8
            drawAmountRow(L("Total"), amount: total, bold: true)
        }

        mutating func drawAmountRow(_ label: String, amount: Double, bold: Bool = false) {
            let weight: UIFont.Weight = bold ? .bold : .regular
            let left = CGRect(x: pageRect.width - margin - 220, y: y, width: 110, height: 20)
            let right = CGRect(x: pageRect.width - margin - 110, y: y, width: 110, height: 20)
            draw(label, in: left, size: bold ? 13 : 11, weight: weight)
            draw(currency(amount), in: right, size: bold ? 13 : 11, weight: weight, alignment: .right)
            y += 24
        }

        mutating func drawFooter(title: String, body: String) {
            ensureSpace(90)
            y += 22
            drawText(title.uppercased(), size: 10, weight: .semibold, color: .secondaryLabel)
            let rect = CGRect(x: margin, y: y + 6, width: pageRect.width - (margin * 2), height: 58)
            draw(body, in: rect, size: 10)
            y += 68
        }

        mutating func ensureSpace(_ height: CGFloat) {
            guard y + height > pageRect.height - margin else { return }
            startPage()
            y = margin
        }

        mutating func drawRule(color: UIColor = UIColor.systemGray3) {
            context.cgContext.setStrokeColor(color.cgColor)
            context.cgContext.setLineWidth(0.7)
            context.cgContext.move(to: CGPoint(x: margin, y: y))
            context.cgContext.addLine(to: CGPoint(x: pageRect.width - margin, y: y))
            context.cgContext.strokePath()
            y += 12
        }

        mutating func drawText(
            _ text: String,
            size: CGFloat,
            weight: UIFont.Weight = .regular,
            color: UIColor = .label,
            top: CGFloat = 0
        ) {
            y += top
            let rect = CGRect(x: margin, y: y, width: pageRect.width - (margin * 2), height: size * 1.6)
            draw(text, in: rect, size: size, weight: weight, color: color)
            y += size * 1.6
        }

        func draw(
            _ text: String,
            in rect: CGRect,
            size: CGFloat,
            weight: UIFont.Weight = .regular,
            color: UIColor = .label,
            alignment: NSTextAlignment = .left
        ) {
            let paragraph = NSMutableParagraphStyle()
            paragraph.alignment = alignment
            (text as NSString).draw(
                in: rect,
                withAttributes: [
                    .font: theme.uiFont(size: size, weight: weight),
                    .foregroundColor: color,
                    .paragraphStyle: paragraph
                ]
            )
        }

        func currency(_ value: Double) -> String {
            let formatter = NumberFormatter()
            formatter.numberStyle = .currency
            formatter.minimumFractionDigits = 2
            formatter.maximumFractionDigits = 2
            return formatter.string(from: NSNumber(value: value)) ?? "$0.00"
        }

        func quantity(_ value: Double) -> String {
            value == value.rounded() ? String(Int(value)) : String(format: "%.1f", value)
        }

        func percentage(_ value: Double) -> String {
            value == value.rounded() ? "\(Int(value))%" : String(format: "%.2f%%", value)
        }

        func aspectFitRect(imageSize: CGSize, in bounds: CGRect) -> CGRect {
            guard imageSize.width > 0, imageSize.height > 0 else { return bounds }
            let scale = min(bounds.width / imageSize.width, bounds.height / imageSize.height)
            let size = CGSize(width: imageSize.width * scale, height: imageSize.height * scale)
            return CGRect(
                x: bounds.midX - size.width / 2,
                y: bounds.midY - size.height / 2,
                width: size.width,
                height: size.height
            )
        }

        func aspectFillRect(imageSize: CGSize, in bounds: CGRect) -> CGRect {
            guard imageSize.width > 0, imageSize.height > 0 else { return bounds }
            let scale = max(bounds.width / imageSize.width, bounds.height / imageSize.height)
            let size = CGSize(width: imageSize.width * scale, height: imageSize.height * scale)
            return CGRect(
                x: bounds.midX - size.width / 2,
                y: bounds.midY - size.height / 2,
                width: size.width,
                height: size.height
            )
        }

        func croppedToVisibleContent(_ image: UIImage) -> UIImage {
            guard let source = image.cgImage else { return image }
            let sampleLimit = 512
            let scale = min(1, CGFloat(sampleLimit) / CGFloat(max(source.width, source.height)))
            let sampleWidth = max(1, Int(CGFloat(source.width) * scale))
            let sampleHeight = max(1, Int(CGFloat(source.height) * scale))
            let bytesPerRow = sampleWidth * 4
            var pixels = [UInt8](repeating: 0, count: sampleHeight * bytesPerRow)
            guard let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
                  let bitmap = CGContext(
                      data: &pixels,
                      width: sampleWidth,
                      height: sampleHeight,
                      bitsPerComponent: 8,
                      bytesPerRow: bytesPerRow,
                      space: colorSpace,
                      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
                  ) else { return image }
            bitmap.interpolationQuality = .medium
            bitmap.draw(source, in: CGRect(x: 0, y: 0, width: sampleWidth, height: sampleHeight))

            var minX = sampleWidth
            var minY = sampleHeight
            var maxX = -1
            var maxY = -1
            for row in 0..<sampleHeight {
                for column in 0..<sampleWidth {
                    let offset = (row * bytesPerRow) + (column * 4)
                    let red = pixels[offset]
                    let green = pixels[offset + 1]
                    let blue = pixels[offset + 2]
                    let alpha = pixels[offset + 3]
                    let visible = alpha > 24 && (red < 242 || green < 242 || blue < 242)
                    if visible {
                        minX = min(minX, column)
                        minY = min(minY, row)
                        maxX = max(maxX, column)
                        maxY = max(maxY, row)
                    }
                }
            }
            guard maxX >= minX, maxY >= minY else { return image }

            let padding = max(3, Int(CGFloat(max(maxX - minX, maxY - minY)) * 0.06))
            minX = max(0, minX - padding)
            minY = max(0, minY - padding)
            maxX = min(sampleWidth - 1, maxX + padding)
            maxY = min(sampleHeight - 1, maxY + padding)

            let inverseScale = 1 / scale
            let cropRect = CGRect(
                x: CGFloat(minX) * inverseScale,
                y: CGFloat(minY) * inverseScale,
                width: CGFloat(maxX - minX + 1) * inverseScale,
                height: CGFloat(maxY - minY + 1) * inverseScale
            ).integral.intersection(CGRect(x: 0, y: 0, width: source.width, height: source.height))
            guard cropRect.width > 1, cropRect.height > 1,
                  let cropped = source.cropping(to: cropRect) else { return image }
            return UIImage(cgImage: cropped, scale: image.scale, orientation: image.imageOrientation)
        }
    }
}
