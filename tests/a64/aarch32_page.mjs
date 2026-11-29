#!/usr/bin/env node
// AArch32's page functions against the interpreter (docs/plan/aarch32-plan.md
// Q6): the AArch32 EL0 cases (tests/a64/aarch32/*.a32.S: branches and
// interworking, IT blocks and an exception inside one, VFP and Advanced
// SIMD traps) on v86 with the MMU on, interpreted and with the page tier
// (a64_page_aarch32, compiling at the first boundary); the outputs must be
// the same. A64_AARCH32_CASES: the case files (default q1,q3,q4);
// A64_AARCH32_PAGE: the switch's value (1; 2 helper calls only, 3 native
// branches only).
import assert from "node:assert/strict";
import { build, actual, root } from "./guest_runner.mjs";

process.env.A64_MMU = "1";
let failures = 0;
for(const cases of (process.env.A64_AARCH32_CASES || "q1,q3,qinterwork,q4,qmul,qitmem,qitreturn,qloadinterwork,qgprmask,qsyncmask,qsyncfault,qfpcopy,qitfph,qitbx,qitcall,qfplocals,qpreload,qpreloadfault,qshiftlr,quqsub8,qitfp,qpc,qstatus,qflagsync,qbitfield,qextend,qfz,qfpcmp,qneonfp,qneonscalar,qneonexact,qneonconvert,qneonsticky,qspcopy,qbarriers").split(","))
{
    const directory = build("aarch32-page-" + cases, [root + "tests/a64/aarch32/el0.c", root + "tests/a64/aarch32/el0_run.S",
        root + `tests/a64/aarch32/${cases}.a32.S`], { cflags: [`-DCASES=${cases}_a32`, "-DA64_MMU"] });
    delete process.env.A64_JIT;
    const interpreted = await actual(directory, { options: { cpu_profile: "generic-arm64-compat32" } });
    process.env.A64_JIT = "1";
    process.env.A64_JIT_HOT = "1";
    const track_helpers = ["qshiftlr", "qpreload", "qitbx", "quqsub8"].includes(cases);
    process.env.A64_JIT_SWITCHES = "a64_page_aarch32=" + (process.env.A64_AARCH32_PAGE || "1") +
        (track_helpers ? ",a64_step_stats=1" : "");
    const compiled = await actual(directory, { options: { cpu_profile: "generic-arm64-compat32" },
        inspect: track_helpers ? cpu => {
            // A32-only counts exclude the A64 C/EL1 test harness, whose
            // portable implementation uses additional unrelated helpers.
            let a32_helpers = 0;
            for(let i = 0; i < 4096; i++) a32_helpers += cpu.wm.exports.a32_helper_word(i, true);
            return { a32_helpers };
        } : null });
    assert.equal(interpreted.status, "ok", cases + " (interpreter): " + interpreted.status);
    assert.equal(compiled.status, "ok", cases + " (page tier): " + compiled.status);
    const a = interpreted.text.split("\n"), b = compiled.text.split("\n");
    const first = a.findIndex((line, i) => line !== b[i]);
    if(first >= 0 || a.length !== b.length)
    {
        failures++;
        console.log(`${cases}: differs at line ${first + 1}\n  interpreter: ${a[first]}\n  page tier:   ${b[first]}`);
        continue;
    }
    const t = compiled.page_tier;
    const helpers = compiled.inspection?.a32_helpers ?? t.helpers;
    if((cases === "qshiftlr" || cases === "qpreload") && +(process.env.A64_AARCH32_PAGE || 1) === 1)
    {
        // Include cold entries; the 128-iteration hot loops must avoid
        // the thousands of A32 helper calls of the old templates.
        assert.ok(helpers < 512 && t.retries < 128,
            cases + ": repeated shifts/hints and both IT paths should stay in compiled code");
    }
    if(cases === "quqsub8" && +(process.env.A64_AARCH32_PAGE || 1) === 1 && !String(process.env.A64_WASM || "").includes("fallback"))
    {
        assert.ok(helpers < 128, "hot UQSUB8 loops should use host SIMD while preserving guest integer/FP-access semantics");
    }
    if(cases === "qsyncmask" && +(process.env.A64_AARCH32_PAGE || 1) === 1)
    {
        assert.ok(t.steps < 768, "validated Thumb load-exclusives should use the synchronization helper without refetching");
    }
    if(cases === "qitbx" && +(process.env.A64_AARCH32_PAGE || 1) === 1)
    {
        assert.ok(helpers < 128 && t.steps < 768, "last-slot IT BX LR should stay native, including skipped, load/fault and interworking paths");
    }
    if((cases === "qloadinterwork" || cases === "qitreturn") && +(process.env.A64_AARCH32_PAGE || 1) === 1)
    {
        // Each case repeats a valid memory return 127 times before trying a fault or condition.
        assert.ok(t.retries < 100, cases + ": valid ARM/Thumb returns should stay in compiled code");
    }
    if(cases === "qspcopy" && +(process.env.A64_AARCH32_PAGE || 1) === 1)
    {
        assert.ok(t.helpers < 128 && t.retries < 128, "APCS stack frames should stay in compiled code");
    }
    if(cases === "qbarriers" && +(process.env.A64_AARCH32_PAGE || 1) === 1)
    {
        assert.ok(t.helpers < 768, "unconditional barriers should stay in compiled code; IT and CP15 barriers retain helpers");
    }
    console.log(`PASS: ${cases}: the same (page tier: ${t.compiled} compiles, ${t.helpers} helper calls, ${t.steps} steps)`);
}
process.exit(failures ? 1 : 0);
