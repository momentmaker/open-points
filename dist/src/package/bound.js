import { createOpenPoints } from "./open-points.js";
export function boundView(load, today) {
    let base;
    let cached;
    return () => {
        const date = today();
        base ??= createOpenPoints(load(), { today: () => date });
        if (cached?.asOfDate !== date)
            cached = base.asOfDate === date ? base : base.asOf(date);
        return cached;
    };
}
