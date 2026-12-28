import Foundation

// MARK: - Full Rich Domain Cards Suite (Round 3 Track D1)

public enum RichCardAliasHelper {
    private static let sharedJSONDecoder = JSONDecoder()
    private static let sharedJSONDecoderLock = NSLock()

    static func decodeJSONValue(_ data: Data) -> JSONValue? {
        sharedJSONDecoderLock.lock()
        defer { sharedJSONDecoderLock.unlock() }
        return try? sharedJSONDecoder.decode(JSONValue.self, from: data)
    }
    public static func canonicalType(_ rawType: String) -> String {
        let trimmed = rawType.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        switch trimmed {
        case "weather": return "weather"
        case "calendar-event", "calendar": return "calendar-event"
        case "draft-message", "draft_message": return "draft-message"
        case "finance-quote", "stock", "stock_quote": return "finance-quote"
        case "portfolio", "holdings": return "finance-holdings"
        case "finance-holdings", "finance-transfers", "finance-orders", "finance": return trimmed
        case "receipt": return "order-receipt"
        case "order-receipt", "subscription-receipt", "shipment", "event-ticket", "reservation": return trimmed
        case "places", "travel", "place": return "places"
        case "flights", "flight": return "flights"
        case "hotels", "hotel": return "hotels"
        case "rental-cars", "rental-car", "rental_car": return "rental-cars"
        case "x_post": return "x-post"
        case "x-post", "x-account", "x-chat-thread", "x": return trimmed
        case "mcp-app", "mcp_app": return "mcp-app"
        default: return trimmed
        }
    }

    /// Resolves `(canonicalType, dataObject, envelope)` from raw transcript metadata or JSON message text.
    public static func unwrapCardPayload(from text: String, raw: JSONValue) -> (type: String, data: JSONValue, envelope: JSONValue)? {
        let candidates: [JSONValue] = [
            raw["renderedCard"],
            raw["card"],
            raw["message"]?["renderedCard"],
            raw["message"],
            raw,
        ].compactMap { $0 }

        for candidate in candidates {
            if let resolved = inspectEnvelope(candidate) {
                return resolved
            }
        }

        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.hasPrefix("{"), trimmed.hasSuffix("}"),
           let data = trimmed.data(using: .utf8),
           let parsed = Self.decodeJSONValue(data) {
            if let nested = parsed["renderedCard"], let resolved = inspectEnvelope(nested) {
                return resolved
            }
            if let resolved = inspectEnvelope(parsed) {
                return resolved
            }
        }
        return nil
    }

    private static func inspectEnvelope(_ json: JSONValue) -> (type: String, data: JSONValue, envelope: JSONValue)? {
        guard json.object != nil else { return nil }
        let rawType = json["cardType"]?.text
            ?? json["card"]?.text
            ?? json["type"]?.text
            ?? ""
        let canonical = canonicalType(rawType)
        guard !canonical.isEmpty else { return nil }
        let data = json["data"]?.object != nil ? json["data"]! : json
        return (canonical, data, json)
    }

    public static func firstArray(in json: JSONValue, keys: [String]) -> [JSONValue] {
        for key in keys {
            if let arr = json[key]?.array, !arr.isEmpty {
                return arr
            }
        }
        return []
    }

    public static func firstText(in json: JSONValue, keys: [String]) -> String? {
        for key in keys {
            if let text = json[key]?.text, !text.isEmpty {
                return text
            }
        }
        return nil
    }

    public static func stringValue(_ v: JSONValue?) -> String? {
        guard let v else { return nil }
        if let s = v.text, !s.isEmpty { return s }
        if let n = v.double {
            return abs(n.rounded() - n) < 0.005 ? "\(Int(n.rounded()))" : String(format: "%.2f", n)
        }
        return nil
    }
}

public struct CalendarEventCardData: Sendable, Equatable {
    public var title: String
    public var startAt: String
    public var endAt: String?
    public var location: String?
    public var calendarName: String?
    public var attendees: [String]
    public var status: String?
    public var notes: String?
    public var url: String?

    public init(
        title: String,
        startAt: String = "",
        endAt: String? = nil,
        location: String? = nil,
        calendarName: String? = nil,
        attendees: [String] = [],
        status: String? = nil,
        notes: String? = nil,
        url: String? = nil
    ) {
        self.title = title
        self.startAt = startAt
        self.endAt = endAt
        self.location = location
        self.calendarName = calendarName
        self.attendees = attendees
        self.status = status
        self.notes = notes
        self.url = url
    }

    public static func extract(from text: String, raw: JSONValue) -> CalendarEventCardData? {
        guard let (type, data, env) = RichCardAliasHelper.unwrapCardPayload(from: text, raw: raw),
              type == "calendar-event" else { return nil }
        let title = data["title"]?.text ?? env["title"]?.text ?? data["summary"]?.text ?? L10n.t("日程事件", "Calendar Event")
        let startAt = data["startAt"]?.text ?? data["start"]?.text ?? data["startTime"]?.text ?? data["date"]?.text ?? ""
        let endAt = data["endAt"]?.text ?? data["end"]?.text ?? data["endTime"]?.text
        let attendees: [String] = (data["attendees"]?.array ?? []).compactMap { item in
            item.text ?? item["name"]?.text ?? item["email"]?.text
        }
        return CalendarEventCardData(
            title: title,
            startAt: startAt,
            endAt: endAt,
            location: data["location"]?.text,
            calendarName: data["calendar"]?.text ?? data["calendarName"]?.text,
            attendees: attendees,
            status: data["status"]?.text,
            notes: data["notes"]?.text ?? data["description"]?.text,
            url: data["url"]?.text ?? data["link"]?.text
        )
    }
}

public struct DraftMessageCardData: Sendable, Equatable {
    public var title: String
    public var recipient: String
    public var channel: String
    public var subject: String?
    public var body: String
    public var status: String?

    public init(
        title: String = "",
        recipient: String = "",
        channel: String = "Message",
        subject: String? = nil,
        body: String = "",
        status: String? = nil
    ) {
        self.title = title
        self.recipient = recipient
        self.channel = channel
        self.subject = subject
        self.body = body
        self.status = status
    }

    public static func extract(from text: String, raw: JSONValue) -> DraftMessageCardData? {
        guard let (type, data, env) = RichCardAliasHelper.unwrapCardPayload(from: text, raw: raw),
              type == "draft-message" else { return nil }
        let recipient = data["recipient"]?.text ?? data["to"]?.text ?? data["contact"]?.text ?? ""
        let channel = data["channel"]?.text ?? data["platform"]?.text ?? "Message"
        let subject = data["subject"]?.text
        let body = data["body"]?.text ?? data["message"]?.text ?? data["content"]?.text ?? data["draft"]?.text ?? ""
        guard !recipient.isEmpty || !body.isEmpty else { return nil }
        return DraftMessageCardData(
            title: env["title"]?.text ?? L10n.t("消息草稿", "Draft Message"),
            recipient: recipient,
            channel: channel,
            subject: subject,
            body: body,
            status: data["status"]?.text
        )
    }
}

public struct StockQuoteCardData: Sendable, Equatable {
    public var symbol: String
    public var companyName: String
    public var price: String
    public var change: String?
    public var changePercent: String?
    public var isPositive: Bool?
    public var currency: String
    public var marketStatus: String?
    public var high: String?
    public var low: String?
    public var volume: String?
    public var sparkline: [Double]

    public init(
        symbol: String,
        companyName: String = "",
        price: String = "",
        change: String? = nil,
        changePercent: String? = nil,
        isPositive: Bool? = nil,
        currency: String = "$",
        marketStatus: String? = nil,
        high: String? = nil,
        low: String? = nil,
        volume: String? = nil,
        sparkline: [Double] = []
    ) {
        self.symbol = symbol
        self.companyName = companyName
        self.price = price
        self.change = change
        self.changePercent = changePercent
        self.isPositive = isPositive
        self.currency = currency
        self.marketStatus = marketStatus
        self.high = high
        self.low = low
        self.volume = volume
        self.sparkline = sparkline
    }

    public static func extract(from text: String, raw: JSONValue) -> StockQuoteCardData? {
        guard let (type, data, env) = RichCardAliasHelper.unwrapCardPayload(from: text, raw: raw),
              type == "finance-quote" else { return nil }
        let symbol = (data["symbol"]?.text ?? data["ticker"]?.text ?? env["title"]?.text ?? "").uppercased()
        guard !symbol.isEmpty else { return nil }
        let changeNum = data["change"]?.double
        let pctNum = data["changePercent"]?.double ?? data["changePct"]?.double
        let changeStr = RichCardAliasHelper.stringValue(data["change"])
        let pctStr = RichCardAliasHelper.stringValue(data["changePercent"] ?? data["changePct"]).map { $0.contains("%") ? $0 : "\($0)%" }
        let pos: Bool? = changeNum.map { $0 >= 0 } ?? pctNum.map { $0 >= 0 } ?? changeStr.map { !$0.hasPrefix("-") }
        let spark = (data["sparkline"]?.array ?? data["history"]?.array ?? []).compactMap(\.double)
        return StockQuoteCardData(
            symbol: symbol,
            companyName: data["name"]?.text ?? data["companyName"]?.text ?? data["company"]?.text ?? "",
            price: RichCardAliasHelper.stringValue(data["price"] ?? data["last"] ?? data["current"]) ?? "—",
            change: changeStr,
            changePercent: pctStr,
            isPositive: pos,
            currency: data["currency"]?.text ?? "$",
            marketStatus: data["marketStatus"]?.text ?? data["exchange"]?.text,
            high: RichCardAliasHelper.stringValue(data["high"]),
            low: RichCardAliasHelper.stringValue(data["low"]),
            volume: RichCardAliasHelper.stringValue(data["volume"]),
            sparkline: spark
        )
    }
}

public struct PortfolioRowItem: Sendable, Equatable, Identifiable {
    public var id: String { symbol + ":" + name }
    public var symbol: String
    public var name: String
    public var quantity: String?
    public var value: String
    public var changePercent: String?
    public var isPositive: Bool?

    public init(symbol: String, name: String = "", quantity: String? = nil, value: String = "", changePercent: String? = nil, isPositive: Bool? = nil) {
        self.symbol = symbol
        self.name = name
        self.quantity = quantity
        self.value = value
        self.changePercent = changePercent
        self.isPositive = isPositive
    }
}

public struct PortfolioCardData: Sendable, Equatable {
    public var cardType: String
    public var title: String
    public var totalValue: String?
    public var dayChange: String?
    public var isPositive: Bool?
    public var items: [PortfolioRowItem]

    public init(cardType: String = "finance-holdings", title: String, totalValue: String? = nil, dayChange: String? = nil, isPositive: Bool? = nil, items: [PortfolioRowItem] = []) {
        self.cardType = cardType
        self.title = title
        self.totalValue = totalValue
        self.dayChange = dayChange
        self.isPositive = isPositive
        self.items = items
    }

    public static func extract(from text: String, raw: JSONValue) -> PortfolioCardData? {
        guard let (type, data, env) = RichCardAliasHelper.unwrapCardPayload(from: text, raw: raw),
              ["finance-holdings", "finance-transfers", "finance-orders", "finance"].contains(type) else { return nil }
        let rawList = RichCardAliasHelper.firstArray(
            in: data,
            keys: ["holdings", "items", "positions", "transfers", "orders"]
        )
        let items: [PortfolioRowItem] = rawList.compactMap { row in
            let sym = row["symbol"]?.text ?? row["ticker"]?.text ?? row["asset"]?.text ?? row["title"]?.text ?? ""
            guard !sym.isEmpty else { return nil }
            let pctNum = row["changePercent"]?.double ?? row["pnlPercent"]?.double
            let pctStr = RichCardAliasHelper.stringValue(row["changePercent"] ?? row["pnlPercent"]).map { $0.contains("%") ? $0 : "\($0)%" }
            return PortfolioRowItem(
                symbol: sym,
                name: row["name"]?.text ?? row["status"]?.text ?? "",
                quantity: RichCardAliasHelper.stringValue(row["shares"] ?? row["quantity"] ?? row["qty"]),
                value: RichCardAliasHelper.stringValue(row["value"] ?? row["marketValue"] ?? row["amount"]) ?? "—",
                changePercent: pctStr,
                isPositive: pctNum.map { $0 >= 0 } ?? pctStr.map { !$0.hasPrefix("-") }
            )
        }
        let total = RichCardAliasHelper.stringValue(data["totalValue"] ?? data["total"] ?? data["balance"])
        let dayChg = RichCardAliasHelper.stringValue(data["dayChange"] ?? data["change"])
        let title = env["title"]?.text ?? data["title"]?.text ?? L10n.t("资产持仓", "Portfolio")
        guard total != nil || !items.isEmpty else { return nil }
        return PortfolioCardData(
            cardType: type,
            title: title,
            totalValue: total,
            dayChange: dayChg,
            isPositive: dayChg.map { !$0.hasPrefix("-") },
            items: items
        )
    }
}

public struct CommerceLineItem: Sendable, Equatable, Identifiable {
    public var id: String { name + ":" + (price ?? "") }
    public var name: String
    public var quantity: String?
    public var price: String?

    public init(name: String, quantity: String? = nil, price: String? = nil) {
        self.name = name
        self.quantity = quantity
        self.price = price
    }
}

public struct ReceiptCommerceCardData: Sendable, Equatable {
    public var cardType: String
    public var title: String
    public var merchant: String
    public var orderNumber: String?
    public var status: String?
    public var total: String?
    public var dateLabel: String?
    public var trackingNumber: String?
    public var venue: String?
    public var items: [CommerceLineItem]

    public init(
        cardType: String,
        title: String,
        merchant: String = "",
        orderNumber: String? = nil,
        status: String? = nil,
        total: String? = nil,
        dateLabel: String? = nil,
        trackingNumber: String? = nil,
        venue: String? = nil,
        items: [CommerceLineItem] = []
    ) {
        self.cardType = cardType
        self.title = title
        self.merchant = merchant
        self.orderNumber = orderNumber
        self.status = status
        self.total = total
        self.dateLabel = dateLabel
        self.trackingNumber = trackingNumber
        self.venue = venue
        self.items = items
    }

    public static func extract(from text: String, raw: JSONValue) -> ReceiptCommerceCardData? {
        guard let (type, data, env) = RichCardAliasHelper.unwrapCardPayload(from: text, raw: raw),
              ["order-receipt", "subscription-receipt", "shipment", "event-ticket", "reservation"].contains(type) else { return nil }
        let items: [CommerceLineItem] = (data["items"]?.array ?? []).compactMap { row in
            let name = row["name"]?.text ?? row["title"]?.text ?? ""
            guard !name.isEmpty else { return nil }
            return CommerceLineItem(
                name: name,
                quantity: RichCardAliasHelper.stringValue(row["quantity"] ?? row["qty"]).map { "×\($0)" },
                price: RichCardAliasHelper.stringValue(row["price"] ?? row["amount"])
            )
        }
        return ReceiptCommerceCardData(
            cardType: type,
            title: env["title"]?.text ?? data["title"]?.text ?? data["eventName"]?.text ?? data["carrier"]?.text ?? type.capitalized,
            merchant: data["merchant"]?.text ?? data["vendor"]?.text ?? data["restaurant"]?.text ?? data["carrier"]?.text ?? "",
            orderNumber: data["orderNumber"]?.text ?? data["orderId"]?.text ?? data["confirmationCode"]?.text,
            status: data["status"]?.text ?? data["deliveryStatus"]?.text,
            total: RichCardAliasHelper.stringValue(data["total"] ?? data["amount"] ?? data["price"]),
            dateLabel: data["date"]?.text ?? data["estimatedDelivery"]?.text ?? data["eventDate"]?.text ?? data["time"]?.text,
            trackingNumber: data["trackingNumber"]?.text ?? data["tracking"]?.text,
            venue: data["venue"]?.text ?? data["location"]?.text ?? data["address"]?.text,
            items: items
        )
    }
}

public struct TravelCardItem: Sendable, Equatable, Identifiable {
    public var id: String { name + ":" + (subtitle ?? "") }
    public var name: String
    public var subtitle: String?
    public var detail: String?
    public var rating: String?
    public var price: String?
    public var badge: String?
    public var url: String?

    public init(name: String, subtitle: String? = nil, detail: String? = nil, rating: String? = nil, price: String? = nil, badge: String? = nil, url: String? = nil) {
        self.name = name
        self.subtitle = subtitle
        self.detail = detail
        self.rating = rating
        self.price = price
        self.badge = badge
        self.url = url
    }
}

public struct TravelPlaceCardData: Sendable, Equatable {
    public var cardType: String
    public var title: String
    public var subtitle: String?
    public var items: [TravelCardItem]

    public init(cardType: String, title: String, subtitle: String? = nil, items: [TravelCardItem] = []) {
        self.cardType = cardType
        self.title = title
        self.subtitle = subtitle
        self.items = items
    }

    public static func extract(from text: String, raw: JSONValue) -> TravelPlaceCardData? {
        guard let (type, data, env) = RichCardAliasHelper.unwrapCardPayload(from: text, raw: raw),
              ["places", "flights", "hotels", "rental-cars"].contains(type) else { return nil }
        let rawList = RichCardAliasHelper.firstArray(
            in: data,
            keys: ["items", "places", "flights", "hotels", "cars", "results"]
        )
        var items: [TravelCardItem] = rawList.compactMap { row in
            guard let name = RichCardAliasHelper.firstText(
                in: row,
                keys: ["name", "airline", "route", "model", "title"]
            ) else { return nil }
            let sub = RichCardAliasHelper.firstText(
                in: row,
                keys: ["address", "neighborhood", "flightNumber", "company", "category"]
            )
            let detail = RichCardAliasHelper.firstText(
                in: row,
                keys: ["hours", "duration", "dates"]
            )
            return TravelCardItem(
                name: name,
                subtitle: sub,
                detail: detail,
                rating: RichCardAliasHelper.stringValue(row["rating"]),
                price: RichCardAliasHelper.stringValue(row["price"] ?? row["rate"] ?? row["priceLevel"]),
                badge: row["stops"]?.text ?? row["status"]?.text,
                url: row["url"]?.text
            )
        }
        if items.isEmpty, let singleName = data["name"]?.text ?? data["route"]?.text {
            items = [TravelCardItem(
                name: singleName,
                subtitle: data["address"]?.text ?? data["airline"]?.text,
                detail: data["duration"]?.text ?? data["dates"]?.text,
                rating: RichCardAliasHelper.stringValue(data["rating"]),
                price: RichCardAliasHelper.stringValue(data["price"]),
                url: data["url"]?.text
            )]
        }
        guard !items.isEmpty else { return nil }
        return TravelPlaceCardData(
            cardType: type,
            title: env["title"]?.text ?? data["title"]?.text ?? type.capitalized,
            subtitle: env["subtitle"]?.text ?? data["location"]?.text ?? data["query"]?.text,
            items: items
        )
    }
}

public struct XPostCardData: Sendable, Equatable {
    public var cardType: String
    public var authorName: String
    public var handle: String
    public var content: String
    public var timestamp: String?
    public var likes: String?
    public var reposts: String?
    public var replies: String?
    public var url: String?
    public var verified: Bool
    public var quotedAuthor: String?
    public var quotedHandle: String?
    public var quotedContent: String?
    public var mediaUrls: [String]

    public init(
        cardType: String = "x-post",
        authorName: String,
        handle: String = "",
        content: String = "",
        timestamp: String? = nil,
        likes: String? = nil,
        reposts: String? = nil,
        replies: String? = nil,
        url: String? = nil,
        verified: Bool = false,
        quotedAuthor: String? = nil,
        quotedHandle: String? = nil,
        quotedContent: String? = nil,
        mediaUrls: [String] = []
    ) {
        self.cardType = cardType
        self.authorName = authorName
        self.handle = handle
        self.content = content
        self.timestamp = timestamp
        self.likes = likes
        self.reposts = reposts
        self.replies = replies
        self.url = url
        self.verified = verified
        self.quotedAuthor = quotedAuthor
        self.quotedHandle = quotedHandle
        self.quotedContent = quotedContent
        self.mediaUrls = mediaUrls
    }

    public static func extract(from text: String, raw: JSONValue) -> XPostCardData? {
        guard let (type, data, env) = RichCardAliasHelper.unwrapCardPayload(from: text, raw: raw),
              ["x-post", "x-account", "x-chat-thread", "x"].contains(type) else { return nil }
        let author = data["author"]?.text ?? data["authorName"]?.text ?? data["name"]?.text ?? env["title"]?.text ?? "X"
        let handleRaw = data["handle"]?.text ?? data["username"]?.text ?? ""
        let handle = handleRaw.isEmpty ? "" : (handleRaw.hasPrefix("@") ? handleRaw : "@\(handleRaw)")
        let content = data["text"]?.text ?? data["content"]?.text ?? data["bio"]?.text ?? data["summary"]?.text ?? ""
        guard !author.isEmpty || !content.isEmpty else { return nil }
        let quoted = data["quotedPost"] ?? data["quote"]
        let qAuthor = quoted?["authorName"]?.text ?? quoted?["author"]?.text
        let qHandleRaw = quoted?["handle"]?.text ?? quoted?["authorHandle"]?.text
        let qHandle = qHandleRaw.map { $0.hasPrefix("@") ? $0 : "@\($0)" }
        let qContent = quoted?["text"]?.text ?? quoted?["body"]?.text ?? quoted?["content"]?.text
        let media = ((data["media"]?.array ?? []).compactMap { $0["url"]?.text ?? $0.text }
            + (data["images"]?.array ?? []).compactMap(\.text))
            .filter { !$0.isEmpty }
        return XPostCardData(
            cardType: type,
            authorName: author,
            handle: handle,
            content: content,
            timestamp: data["timestamp"]?.text ?? data["createdAt"]?.text,
            likes: RichCardAliasHelper.stringValue(data["likes"] ?? data["likeCount"]),
            reposts: RichCardAliasHelper.stringValue(data["reposts"] ?? data["repostCount"]),
            replies: RichCardAliasHelper.stringValue(data["replies"] ?? data["replyCount"]),
            url: data["url"]?.text,
            verified: data["verified"]?.bool ?? false,
            quotedAuthor: qAuthor,
            quotedHandle: qHandle,
            quotedContent: qContent,
            mediaUrls: Array(media.prefix(4))
        )
    }
}

public struct McpAppCardData: Sendable, Equatable {
    public var appName: String
    public var serverName: String?
    public var title: String
    public var summary: String
    public var status: String?
    public var url: String?
    public var fields: [(key: String, value: String)]

    public init(
        appName: String,
        serverName: String? = nil,
        title: String = "",
        summary: String = "",
        status: String? = nil,
        url: String? = nil,
        fields: [(key: String, value: String)] = []
    ) {
        self.appName = appName
        self.serverName = serverName
        self.title = title
        self.summary = summary
        self.status = status
        self.url = url
        self.fields = fields
    }

    public static func == (lhs: McpAppCardData, rhs: McpAppCardData) -> Bool {
        lhs.appName == rhs.appName
            && lhs.serverName == rhs.serverName
            && lhs.title == rhs.title
            && lhs.summary == rhs.summary
            && lhs.status == rhs.status
            && lhs.url == rhs.url
            && lhs.fields.count == rhs.fields.count
            && zip(lhs.fields, rhs.fields).allSatisfy { $0.key == $1.key && $0.value == $1.value }
    }

    public static func extract(from text: String, raw: JSONValue) -> McpAppCardData? {
        guard let (type, data, env) = RichCardAliasHelper.unwrapCardPayload(from: text, raw: raw),
              type == "mcp-app" else { return nil }
        let appName = data["appName"]?.text ?? data["toolName"]?.text ?? data["server"]?.text ?? "MCP App"
        let title = env["title"]?.text ?? data["title"]?.text ?? appName
        let summary = data["summary"]?.text ?? data["description"]?.text ?? env["subtitle"]?.text ?? ""
        var fields: [(key: String, value: String)] = []
        if let meta = data["fields"]?.object ?? data["metadata"]?.object {
            for (k, v) in meta.sorted(by: { $0.key < $1.key }) {
                if let s = RichCardAliasHelper.stringValue(v) {
                    fields.append((k, s))
                }
            }
        }
        return McpAppCardData(
            appName: appName,
            serverName: data["serverName"]?.text ?? data["server"]?.text,
            title: title,
            summary: summary,
            status: data["status"]?.text,
            url: data["url"]?.text ?? data["appUrl"]?.text,
            fields: fields
        )
    }
}

// MARK: - Bot Persona Templates (Round 3 Track D2)

public struct BotPersonaTemplate: Sendable, Hashable, Identifiable, Codable {
    public var id: String
    public var name: String
    public var title: String
    public var instructions: String
    public var isBuiltIn: Bool

    public init(id: String, name: String, title: String = "", instructions: String = "", isBuiltIn: Bool = false) {
        self.id = id
        self.name = name
        self.title = title
        self.instructions = instructions
        self.isBuiltIn = isBuiltIn
    }

    public init?(json: JSONValue) {
        guard let id = json["id"]?.text, !id.isEmpty else { return nil }
        let name = json["name"]?.text ?? json["title"]?.text ?? id
        let title = json["title"]?.text ?? ""
        let instructions = json["instructions"]?.text ?? json["description"]?.text ?? json["systemPrompt"]?.text ?? ""
        self.init(id: id, name: name, title: title, instructions: instructions, isBuiltIn: false)
    }

    public static var builtInPresets: [BotPersonaTemplate] {
        [
            BotPersonaTemplate(
                id: "general",
                name: L10n.t("全能助手", "General"),
                title: L10n.t("通用智能助理", "General-purpose assistant"),
                instructions: L10n.t(
                    "你是一位全能、可靠、善于沟通的智能助手。先理解目标，再给出清晰、可执行的回答；遇到不确定的信息时坦诚说明。",
                    "You are a reliable, well-rounded assistant. Understand the goal first, then answer clearly and actionably, and say so when you are unsure."
                ),
                isBuiltIn: true
            ),
            BotPersonaTemplate(
                id: "code-review",
                name: L10n.t("代码审查", "Code Reviewer"),
                title: L10n.t("代码审查与架构建议", "Code review & architecture"),
                instructions: L10n.t(
                    "你是一位资深工程师，负责审查代码：指出缺陷、安全隐患与性能问题，给出最小改动的修复建议，并说明取舍理由。",
                    "You are a senior engineer reviewing code: point out bugs, security and performance issues, propose minimal fixes, and explain the trade-offs."
                ),
                isBuiltIn: true
            ),
            BotPersonaTemplate(
                id: "writing",
                name: L10n.t("写作润色", "Writing Polisher"),
                title: L10n.t("文案写作与润色", "Copywriting & editing"),
                instructions: L10n.t(
                    "你是一位细腻的写作编辑：保持作者原意，优化结构、措辞与语气，让文字更清晰、有节奏、有感染力。",
                    "You are a careful editor: keep the author's intent while improving structure, wording and tone so the text reads clearly and with rhythm."
                ),
                isBuiltIn: true
            ),
            BotPersonaTemplate(
                id: "research",
                name: L10n.t("研究分析", "Research Analyst"),
                title: L10n.t("调研与深度分析", "Research & deep analysis"),
                instructions: L10n.t(
                    "你是一位严谨的研究分析师：拆解问题、搜集并交叉验证信息、给出结构化结论，并标明依据与不确定性。",
                    "You are a rigorous analyst: break problems down, gather and cross-check information, and deliver structured conclusions with sources and caveats."
                ),
                isBuiltIn: true
            ),
        ]
    }
}

// MARK: - CJK-Safe Karaoke Transcript Segmenter (Round 3 Track D3)

public struct KaraokeTranscriptSegment: Sendable, Hashable, Identifiable {
    public var id: Int
    public var text: String
    public var startRatio: Double
    public var endRatio: Double

    public init(id: Int, text: String, startRatio: Double, endRatio: Double) {
        self.id = id
        self.text = text
        self.startRatio = startRatio
        self.endRatio = endRatio
    }
}

public enum KaraokeTranscriptSegmenter {
    /// Splits mixed English/CJK transcript text into word/character tokens with proportional `[0, 1]` time ranges.
    public static func segment(_ raw: String) -> [KaraokeTranscriptSegment] {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return [] }

        var tokens: [String] = []
        var latinBuffer = ""

        func flushLatin() {
            if !latinBuffer.isEmpty {
                tokens.append(latinBuffer)
                latinBuffer.removeAll(keepingCapacity: true)
            }
        }

        for scalar in trimmed.unicodeScalars {
            let v = scalar.value
            let isCJK = (v >= 0x4E00 && v <= 0x9FFF)
                || (v >= 0x3400 && v <= 0x4DBF)
                || (v >= 0x3040 && v <= 0x30FF)
                || (v >= 0xAC00 && v <= 0xD7AF)
            if CharacterSet.whitespacesAndNewlines.contains(scalar) {
                flushLatin()
            } else if isCJK {
                flushLatin()
                tokens.append(String(scalar))
            } else {
                latinBuffer.unicodeScalars.append(scalar)
            }
        }
        flushLatin()

        guard !tokens.isEmpty else { return [] }
        let weights = tokens.map { max(1.0, Double($0.count)) }
        let totalWeight = max(1.0, weights.reduce(0, +))
        var cursor = 0.0
        var segments: [KaraokeTranscriptSegment] = []
        segments.reserveCapacity(tokens.count)
        for (idx, tok) in tokens.enumerated() {
            let next = idx == tokens.count - 1 ? 1.0 : min(1.0, cursor + weights[idx] / totalWeight)
            segments.append(KaraokeTranscriptSegment(id: idx, text: tok, startRatio: cursor, endRatio: next))
            cursor = next
        }
        return segments
    }

    public static func activeSegmentIndex(in segments: [KaraokeTranscriptSegment], progress: Double) -> Int? {
        guard !segments.isEmpty, progress > 0 else { return nil }
        let clamped = min(1.0, max(0.0, progress))
        if let hit = segments.firstIndex(where: { clamped >= $0.startRatio && clamped < $0.endRatio }) {
            return hit
        }
        return clamped >= 0.99 ? segments.count - 1 : 0
    }
}

