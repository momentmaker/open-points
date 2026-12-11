const XML_ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" };
export const escapeXml = (s) => s.replace(/[&<>"']/g, (c) => XML_ESCAPES[c]);
const NAME = "[A-Za-z_:][\\w.:-]*";
const TOKEN = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[[\s\S]*?\]\]>|<\/?[^<>]*>|[^<]+|</g;
const CLOSE = new RegExp(`^</(${NAME})\\s*>$`);
const OPEN = new RegExp(`^<(${NAME})((?:\\s+${NAME}\\s*=\\s*(?:"[^"<]*"|'[^'<]*'))*)\\s*(/?)>$`);
const ATTRIBUTE = new RegExp(`(${NAME})\\s*=\\s*(?:"([^"<]*)"|'([^'<]*)')`, "g");
const ENTITY = /&(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);/g;
const badAmpersand = (text) => text.replace(ENTITY, "").includes("&");
function tagProblems(token, stack) {
    const close = token.match(CLOSE);
    if (close) {
        const open = stack.pop();
        return open === close[1] ? [] : [`</${close[1]}> closes ${open === undefined ? "nothing" : `<${open}>`}`];
    }
    const open = token.match(OPEN);
    if (!open)
        return [`malformed tag ${token}`];
    const problems = [];
    const names = new Set();
    for (const [, name, double, single] of open[2].matchAll(ATTRIBUTE)) {
        if (names.has(name))
            problems.push(`<${open[1]}> repeats the attribute ${name}`);
        names.add(name);
        if (badAmpersand(double ?? single ?? ""))
            problems.push(`<${open[1]} ${name}> has a raw "&"`);
    }
    if (open[3] !== "/")
        stack.push(open[1]);
    return problems;
}
export function xmlProblems(xml) {
    const problems = [];
    const stack = [];
    let roots = 0;
    for (const [token] of xml.matchAll(TOKEN)) {
        if (token.startsWith("<!--") || token.startsWith("<?"))
            continue;
        const inside = stack.length > 0;
        if (token.startsWith("<![CDATA[")) {
            if (!inside)
                problems.push("CDATA outside the root element");
        }
        else if (token.startsWith("<") && token.length > 1) {
            if (!inside && !token.startsWith("</") && ++roots > 1)
                problems.push(`a second root element ${token}`);
            problems.push(...tagProblems(token, stack));
        }
        else if (token === "<") {
            problems.push('a raw "<" in text');
        }
        else if (!inside) {
            if (token.trim() !== "")
                problems.push(`text outside the root element: ${token.trim().slice(0, 40)}`);
        }
        else if (badAmpersand(token)) {
            problems.push(`a raw "&" in text: ${token.trim().slice(0, 40)}`);
        }
    }
    if (roots === 0)
        problems.push("no root element");
    if (stack.length > 0)
        problems.push(`unclosed ${stack.map((name) => `<${name}>`).join(", ")}`);
    return problems;
}
