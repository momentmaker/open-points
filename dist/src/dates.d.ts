export type DateSpec = string | {
    not_before: string;
    not_after: string;
};
export interface Window {
    start: string;
    end: string;
}
export declare function isValidFullDate(s: string): boolean;
export declare function realDate(date: string): string;
export declare function isValidMonthDay(s: string): boolean;
export declare function toWindow(spec: DateSpec): Window;
export declare function localToday(now?: Date): string;
