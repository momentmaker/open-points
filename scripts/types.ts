import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { generateTypes } from "../src/types/generate.js";

const root = join(import.meta.dirname, "..");
const text = await generateTypes(join(root, "schema", "v0"));
writeFileSync(join(root, "src", "types", "schema.ts"), text);
console.log("wrote src/types/schema.ts");
