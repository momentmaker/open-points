export type FullDate = string;
export type Id = string;
export type DateSpec = (PartialDate | {
    not_before: FullDate;
    not_after: FullDate;
});
export type PartialDate = string;
/**
 * @minItems 1
 */
export type Sources = [Source, ...(Source)[]];
export type Source = {
    url: Url;
    archive_url: OptionalUrl;
    type: ("primary" | "secondary");
    kind: ("official-page" | "terms" | "cfpb-agreement" | "press-release" | "program-announcement" | "blog" | "forum");
    accessed: FullDate;
    quote: (string | null);
};
export type Url = string;
export type OptionalUrl = (Url | null);
export type Slug = string;
export type AwardChartState = {
    program: Id;
    pricing: ("chart" | "dynamic" | "unknown");
    unit: ({
        kind: "points";
    } | {
        kind: "currency";
        currency: string;
    } | {
        kind: "named";
        name: string;
    });
    one_way: ("allowed" | "half-round-trip" | "not-allowed" | null);
    zones: (ZoneSet | null);
    tables: ([Table, ...(Table)[]] | null);
    distance_basis: ("trip" | "segment" | null);
    seasons: ({
        /**
         * @minItems 1
         *
         * Items: This interface was referenced by `undefined`'s JSON-Schema
         * via the `definition` "dateRange".
         */
        [k: string]: [
            ({
                start: FullDate;
                end: FullDate;
            } | {
                start: MonthDay;
                end: MonthDay;
                recurring: true;
            }),
            ...(({
                start: FullDate;
                end: FullDate;
            } | {
                start: MonthDay;
                end: MonthDay;
                recurring: true;
            }))[]
        ] | undefined;
    } | null);
    surcharges: {
        default: ("none" | "low" | "high" | null);
        by_carrier: {
            [k: string]: {
                level: ("none" | "low" | "high" | null);
                typical_usd: (number | null);
            } | undefined;
        };
    };
    dynamic: ({
        floor: (Prices | null);
        cap: (Prices | null);
    } | null);
    dynamic_carriers: Id[];
    notes: {
        stopovers: (string | null);
        open_jaw: (string | null);
        mixed_cabin: (string | null);
    };
};
export type Countries = string[];
export type Regions = string[];
export type AirportCodes = string[];
export type MonthDay = string;
export type CardState = {
    name: LocalizedName;
    issuer: Id;
    network: ("visa" | "mastercard" | "amex" | "discover" | "jcb" | "diners");
    segment: ("personal" | "business" | "corporate");
    family: (Slug | None | null);
    status: ("active" | "closed-to-new" | "product-change-only" | "discontinued");
    predecessor: (Id | None | null);
    program: Id;
    annual_fee: (AnnualFee | null);
    fx_fee_bps: (number | null);
    earn: (EarnMap | null);
    credits: (CreditMap | null);
    benefits: (BenefitMap | null);
    business: (Business | None | null);
    requires_local_credit_history: (boolean | null);
    card_type: ("credit" | "charge" | null);
    offers: (OfferMap | null);
    links: {
        official: OptionalUrl;
        terms: OptionalUrl;
    };
};
export type None = "none";
export type Credit = {
    label: string;
    amount: Money;
    frequency: ("monthly" | "quarterly" | "semiannual" | "annual" | "every-n-years");
    every_years: (number | null);
    reset: ("calendar" | "cardmember");
    enrollment_required: boolean;
    merchants: (string[] | null);
};
export type HotelChartState = {
    program: Id;
    pricing: ("chart" | "dynamic" | "unknown");
    categories: ({
        [k: string]: {
            [k: string]: number | null | undefined;
        } | undefined;
    } | null);
    dynamic: ({
        floor: (number | null);
        cap: (number | null);
    } | null);
    notes: {
        free_night: (string | null);
        other: (string | null);
    };
};
export type ProgramState = {
    name: LocalizedName;
    type: ("bank" | "airline" | "hotel" | "retail");
    operator: (Id | None);
    pooling: ("own-cards" | "household" | "anyone" | "none" | null);
    bookable: (Bookable | None);
    links: Links;
};
export type RuleState = {
    issuer: Id;
    effect: ("no-approval" | "no-bonus");
    applies_to: ({
        issuer: true;
    } | {
        family: Slug;
    } | {
        cards: CardList;
    });
    type: ("new-account-limit" | "holding-limit" | "bonus-lookback" | "exclusive-holding" | "discretionary");
    params: {
        [k: string]: unknown | undefined;
    };
    summary: LocalizedName;
    status: ("active" | "ended");
};
/**
 * @minItems 1
 *
 */
export type CardList = [Id, ...(Id)[]];
/**
 * @minItems 1
 *
 */
export type Segments = [("personal" | "business" | "corporate"), ...(("personal" | "business" | "corporate"))[]];
export interface Airports {
    $schema: "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/airports.schema.json";
    id: "global/geo/airports";
    source: {
        url: string;
        fetched: FullDate;
    };
    /**
     * @minItems 1
     */
    airports: [
        {
            iata: string;
            name: string;
            country: string;
            region: string;
            lat: number;
            lon: number;
        },
        ...({
            iata: string;
            name: string;
            country: string;
            region: string;
            lat: number;
            lon: number;
        })[]
    ];
}
export interface AllianceTimeline {
    $schema: "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/alliance.schema.json";
    id: Id;
    initial: {
        effective: DateSpec;
        state: AllianceState;
        sources: Sources;
    };
    events: Event[];
}
export interface AllianceState {
    name: LocalizedName;
    members: {
        [k: string]: true | undefined;
    };
    members_complete: boolean;
}
export interface LocalizedName {
    [k: string]: string | undefined;
}
export interface Event {
    key: Slug;
    announced: (PartialDate | null);
    effective: DateSpec;
    audience: ("new" | "existing" | "all");
    /**
     * @minItems 1
     *
     * Items: This interface was referenced by `TimelineFile`'s JSON-Schema
     * via the `definition` "change".
     */
    changes: [
        ({
            op: "set";
            path: string;
            from: unknown;
            to: unknown;
        } | {
            op: "add";
            path: string;
            to: unknown;
        } | {
            op: "remove";
            path: string;
            from: unknown;
        }),
        ...(({
            op: "set";
            path: string;
            from: unknown;
            to: unknown;
        } | {
            op: "add";
            path: string;
            to: unknown;
        } | {
            op: "remove";
            path: string;
            from: unknown;
        }))[]
    ];
    sources: Sources;
    note: (string | null);
}
export interface AwardChartTimeline {
    $schema: "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/award-chart.schema.json";
    id: Id;
    initial: {
        effective: DateSpec;
        state: AwardChartState;
        sources: Sources;
    };
    events: Event[];
}
export interface ZoneSet {
    [k: string]: {
        countries: Countries;
        regions: Regions;
        regions_exclude: Regions;
        airports_include: AirportCodes;
        airports_exclude: AirportCodes;
    } | {
        rest: true;
        except: Countries;
    } | undefined;
}
export interface Table {
    carriers: (("own" | "partners" | "all") | {
        /**
         * @minItems 1
         */
        carriers: [Id, ...(Id)[]];
    });
    trip: ("one-way" | "round-trip");
    season: (Slug | null);
    distance_basis?: ("trip" | "segment");
    zones?: ZoneSet;
    within?: ("same-country" | Slug | Area);
    tier?: {
        name: string;
        rank: number;
    };
    connections_change_price?: true;
    /**
     * @minItems 1
     */
    rows: [Row, ...(Row)[]];
}
export interface Area {
    countries: Countries;
    regions: Regions;
    airports: AirportCodes;
}
export interface Row {
    from: (Slug | null);
    to: (Slug | null);
    symmetric: boolean;
    distance: (Band | null);
    prices: Prices;
}
export interface Band {
    min: number;
    max: (number | null);
}
export interface Prices {
    economy: (number | null | "none");
    premium: (number | null | "none");
    business: (number | null | "none");
    first: (number | null | "none");
}
export interface CardTimeline {
    $schema: "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/card.schema.json";
    id: Id;
    initial: {
        effective: DateSpec;
        state: CardState;
        sources: Sources;
    };
    events: Event[];
}
export interface AnnualFee {
    amount: number;
    currency: string;
    tax_included: (boolean | null);
    first_year_waived: boolean;
    waiver_condition: (string | null);
}
export interface EarnMap {
    [k: string]: Earn | undefined;
}
export interface Earn {
    label: string;
    category: Slug;
    points: number;
    per: Money;
    rounding: ("per-transaction" | "per-statement" | null);
    cap: ({
        amount: Money;
        period: ("month" | "quarter" | "year" | "cardmember-year");
    } | None | null);
    min_transaction: (Money | None | null);
    cap_group: (Slug | None | null);
    channel: ("direct" | "portal" | "any");
    rotating: boolean;
    auto_top_category: boolean;
}
export interface Money {
    amount: number;
    currency: string;
}
export interface CreditMap {
    [k: string]: Credit | undefined;
}
export interface BenefitMap {
    [k: string]: Benefit | undefined;
}
export interface Benefit {
    label: string;
    kind: ("lounge" | "status" | "companion-certificate" | "free-bag" | "insurance" | "other");
    detail: (string | null);
}
export interface Business {
    reports_to_personal_credit: (boolean | null);
    personal_guarantee: (boolean | null);
    sole_proprietor_ok: (boolean | null);
}
export interface OfferMap {
    [k: string]: Offer | undefined;
}
export interface Offer {
    /**
     * @minItems 1
     */
    tiers: [Tier, ...(Tier)[]];
    eligibility_text: (string | null);
    via: (string | null);
    ends?: FullDate;
}
export interface Tier {
    spend: Money;
    months: number;
    up_to?: boolean;
    /**
     * @minItems 1
     *
     * Items: This interface was referenced by `undefined`'s JSON-Schema
     * via the `definition` "reward".
     */
    rewards: [
        ({
            type: "points";
            points: number;
            program: Id;
        } | {
            type: "statement-credit";
            amount: Money;
        } | {
            type: "certificate";
            label: string;
        }),
        ...(({
            type: "points";
            points: number;
            program: Id;
        } | {
            type: "statement-credit";
            amount: Money;
        } | {
            type: "certificate";
            label: string;
        }))[]
    ];
}
export interface CarrierTimeline {
    $schema: "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/carrier.schema.json";
    id: Id;
    initial: {
        effective: DateSpec;
        state: CarrierState;
        sources: Sources;
    };
    events: Event[];
}
export interface CarrierState {
    name: LocalizedName;
    iata: string;
    program: (Id | None | null);
}
export interface Categories {
    $schema: "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/categories.schema.json";
    id: "global/taxonomy/categories";
    categories: {
        [k: string]: {
            name: LocalizedName;
        } | undefined;
    };
}
export interface Links {
    official: OptionalUrl;
}
export interface HotelChartTimeline {
    $schema: "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/hotel-chart.schema.json";
    id: Id;
    initial: {
        effective: DateSpec;
        state: HotelChartState;
        sources: Sources;
    };
    events: Event[];
}
export interface IssuerTimeline {
    $schema: "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/issuer.schema.json";
    id: Id;
    initial: {
        effective: DateSpec;
        state: IssuerState;
        sources: Sources;
    };
    events: Event[];
}
export interface IssuerState {
    name: LocalizedName;
    parent: (Id | None | null);
    links: Links;
}
export interface ProgramTimeline {
    $schema: "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/program.schema.json";
    id: Id;
    initial: {
        effective: DateSpec;
        state: ProgramState;
        sources: Sources;
    };
    events: Event[];
}
export interface Bookable {
    default: ("alliance" | "none");
    exclude: ({
        [k: string]: {
            note: (string | null);
        } | undefined;
    } | null);
    include: ({
        [k: string]: {
            note: (string | null);
        } | undefined;
    } | null);
}
export interface RuleTimeline {
    $schema: "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/rule.schema.json";
    id: Id;
    initial: {
        effective: DateSpec;
        state: RuleState;
        sources: Sources;
    };
    events: Event[];
}
export interface NewAccountLimit {
    max_existing: number;
    window: ({
        months: number;
    } | {
        days: number;
    });
    counts: {
        issuers: ("all" | "same");
        segments: Segments;
        reports_to_personal_credit: (true | null);
        authorized_user: boolean;
        card_types: ([("credit" | "charge"), ...(("credit" | "charge"))[]] | null);
    };
}
export interface HoldingLimit {
    max_existing: number;
    counts: {
        segments: Segments;
        card_types: ([("credit" | "charge"), ...(("credit" | "charge"))[]] | null);
    };
}
export interface BonusLookback {
    lookback: (({
        months: number;
    } | {
        days: number;
    }) | "lifetime");
    trigger: ("bonus-received" | "opened" | "held");
    on: ("this-card" | ({
        issuer: true;
    } | {
        family: Slug;
    } | {
        cards: CardList;
    }));
}
export interface ExclusiveHolding {
    while_holding: ("this-card" | ({
        issuer: true;
    } | {
        family: Slug;
    } | {
        cards: CardList;
    }));
}
export interface TimelineFile {
    $schema: string;
    id: Id;
    initial: {
        effective: DateSpec;
        state: {
            [k: string]: unknown | undefined;
        };
        sources: Sources;
    };
    events: Event[];
}
export interface TransferBonus {
    $schema: "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/transfer-bonus.schema.json";
    id: Id;
    transfer: Id;
    percent: number;
    start: FullDate;
    end: FullDate;
    targeted: boolean;
    sources: Sources;
}
export interface TransferTimeline {
    $schema: "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/transfer.schema.json";
    id: Id;
    initial: {
        effective: DateSpec;
        state: TransferState;
        sources: Sources;
    };
    events: Event[];
}
export interface TransferState {
    from: Id;
    to: Id;
    ratio: (Ratio | null);
    block_bonus: ({
        every: number;
        bonus: number;
    } | None | null);
    minimum: (number | None | null);
    increment: (number | None | null);
    fee: (None | null | {
        per_points: number;
        amount: Money;
        cap: (Money | None | null);
    } | {
        annual: Money;
    });
    annual_cap: (number | None | null);
    transfer_time: ({
        min_hours: number;
        max_hours: number;
    } | null);
    requires_any_card: (Id[] | null);
    ratio_by_card: ({
        [k: string]: Ratio | undefined;
    } | null);
    status: ("active" | "ended");
}
export interface Ratio {
    from: number;
    to: number;
}
