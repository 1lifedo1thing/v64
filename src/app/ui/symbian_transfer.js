// @ts-check
import { dialog, h, replace } from "./dom.js";
import { transfer_card_files } from "../../symbian/transfer_card.js";

/** @param {Awaited<ReturnType<typeof transfer_card_files>>} files */
export function transfer_paths(files)
{
    return h("ul", null, files.map(({ path }) => h("li", null, h("code", null, path))));
}

export const SYBORG_TRANSFER_HELP = "Open transferred files in E:\\Transfer. To install a SIS or SISX, choose Send Files… again.";
const INSTALL_HELP = "After restarting the phone, choose Send Files… again to open a package in the Symbian installer.";

/** @param {string[]} names */
export async function choose_install_package(names)
{
    const select = /** @type {HTMLSelectElement} */ (h("select", { "aria-label": "Package on E:" },
        names.map(name => h("option", { value: name }, name))));
    const open = await dialog({ title: "Install from E:",
        body: h("label.field", null, h("span", null, "Installation package"), select), focus: select,
        buttons: [{ label: "Cancel", value: false }, { label: "Open Installer", value: true, primary: true }] });
    return open ? select.value : undefined;
}

/**
 * @param {(files: Awaited<ReturnType<typeof transfer_card_files>>, signal: AbortSignal, progress: (name: string, written: number, total: number) => void) => Promise<void>} attach
 * @param {string} device_name
 * @param {boolean} [existing_volume]
 */
export function show_file_transfer(attach, device_name, existing_volume = false)
{
    return new Promise(resolve => {
        const element = /** @type {HTMLDialogElement} */ (h("dialog.dialog.file-transfer", { "aria-labelledby": "file-transfer-title" }));
        const input = /** @type {HTMLInputElement} */ (h("input", { type: "file", multiple: true }));
        const paths = h("div"), status = h("p", { role: "status" });
        let controller = new AbortController(), busy = false;
        /** @type {Awaited<ReturnType<typeof transfer_card_files>>} */
        let selected = [];
        const close = () => { controller.abort(); element.close(); element.remove(); resolve(undefined); };
        const cancel = /** @type {HTMLButtonElement} */ (h("button", { type: "button", onclick: close }, "Cancel"));
        const use = /** @type {HTMLButtonElement} */ (h("button.primary", { type: "button", disabled: true, onclick: async () => {
            if(busy || !selected.length) return;
            busy = input.disabled = use.disabled = true;
            cancel.disabled = !existing_volume;
            status.textContent = existing_volume ? "Waiting for the phone’s file service…" : "Writing the transfer card…";
            try
            {
                await attach(selected, controller.signal, (name, written, total) => {
                    status.textContent = name + " — " + (written / 1048576).toFixed(1) + " of " +
                        (total / 1048576).toFixed(1) + " MiB";
                });
                close();
            }
            catch(error)
            {
                status.textContent = error.message;
                busy = input.disabled = cancel.disabled = false;
                use.disabled = false;
            }
        } }, existing_volume ? "Send files" : "Save card and power off"));
        input.onchange = async () => {
            controller.abort();
            const { signal } = controller = new AbortController();
            const files = Array.from(input.files || []);
            selected = [];
            use.disabled = true;
            replace(paths);
            status.textContent = files.length ? "Checking files…" : "";
            if(!files.length) return;
            try
            {
                const result = await transfer_card_files(files, signal, existing_volume);
                if(signal.aborted) return;
                selected = result;
                replace(paths, transfer_paths(selected), !existing_volume && selected.some(file => file.folder === "INSTALL") && h("p.note", null, INSTALL_HELP));
                status.textContent = "";
                use.disabled = false;
            }
            catch(error)
            {
                if(!signal.aborted) status.textContent = error.message;
            }
        };
        element.append(h("form", { method: "dialog", onsubmit: event => event.preventDefault() },
            h("h2#file-transfer-title", null, "Send Files to " + device_name),
            h("div.dialog-body", null,
                h("p", null, existing_volume ? "Files are saved to the phone’s mass memory. You can open a transferred package in the Symbian installer." : "Save any open work to C: first. Saving this card replaces the temporary E: drive and powers off the VM. Start it again to open the files."),
                h("label.field", null, h("span", null, "Files"), input), paths, status),
            h("div.dialog-buttons", null, cancel, use)));
        element.addEventListener("cancel", event => { event.preventDefault(); if(!busy || existing_volume) close(); });
        document.body.append(element);
        element.showModal();
        input.focus();
    });
}
