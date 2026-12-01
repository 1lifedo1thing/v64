import fs from "node:fs";
import { prepare_ipa } from "../../src/ios/ipa_prepare.js";
import { ios_restore } from "../../src/ios/catalog.js";

const [input, output, ...options] = process.argv.slice(2);
const usage = "usage: prepare-ipa.mjs input.ipa new-output.ipa [--no-graphics] [--target <model> <build>]";
if(!output) throw new Error(usage);
let graphics = true, target;
while(options.length)
{
    const option = options.shift();
    if(option === "--no-graphics" && graphics) graphics = false;
    else if(option === "--target" && !target)
    {
        const [model, build] = options.splice(0, 2);
        if(!ios_restore(model, build)) throw new Error(`Unknown iPhone target: ${model || "missing model"} ${build || "missing build"}`);
        target = { model, build };
    }
    else throw new Error(usage);
}
const source = fs.openSync(input, "r"), destination = fs.openSync(output, "wx");
let success = false;
try
{
    const size = fs.fstatSync(source).size;
    const manifest = await prepare_ipa((at, count) => {
        const bytes = new Uint8Array(count);
        if(fs.readSync(source, bytes, 0, count, at) !== count) throw new Error("Short IPA read");
        return bytes;
    }, size, bytes => {
        if(fs.writeSync(destination, bytes) !== bytes.length) throw new Error("Short IPA write");
    }, { graphics, target });
    fs.fsyncSync(destination);
    fs.writeFileSync(output + ".json", JSON.stringify(manifest, null, 2) + "\n", { flag: "wx" });
    success = true;
    console.log(manifest.bundle_id + " " + manifest.version + ": " + manifest.prepared_size + " bytes, " + manifest.trusted.length + " code images");
}
finally { fs.closeSync(source); fs.closeSync(destination); if(!success) fs.unlinkSync(output); }
