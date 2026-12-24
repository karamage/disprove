(() => {
  const lang = document.documentElement.lang === "ja" ? "ja" : "en";

  /* 1. Theme toggle (archival paper light default, optional dark bench mode) */
  const root = document.documentElement;
  const themeBtn = document.getElementById("theme-toggle");
  const savedTheme = localStorage.getItem("disprove-theme");
  const urlDark = new URLSearchParams(window.location.search).get("theme") === "dark";
  const applyTheme = (theme) => {
    root.setAttribute("data-theme", theme);
    if (themeBtn) {
      themeBtn.textContent = theme === "dark" ? (lang === "ja" ? "ライト" : "Light") : (lang === "ja" ? "ダーク" : "Dark");
      themeBtn.setAttribute("aria-pressed", String(theme === "dark"));
    }
  };
  applyTheme(urlDark ? "dark" : savedTheme || "light");
  if (themeBtn) {
    themeBtn.addEventListener("click", () => {
      const next = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
      localStorage.setItem("disprove-theme", next);
      applyTheme(next);
    });
  }

  /* 2. Copy command buttons */
  document.querySelectorAll("[data-copy]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const text = btn.getAttribute("data-copy") || "";
      try {
        await navigator.clipboard.writeText(text);
        const orig = btn.textContent;
        btn.setAttribute("data-copied", "true");
        btn.textContent = lang === "ja" ? "コピー済" : "Copied";
        setTimeout(() => {
          btn.removeAttribute("data-copied");
          btn.textContent = orig;
        }, 1600);
      } catch {
        const range = document.createRange();
        const codeEl = btn.parentElement?.querySelector("code");
        if (codeEl) {
          range.selectNodeContents(codeEl);
          const sel = window.getSelection();
          sel?.removeAllRanges();
          sel?.addRange(range);
        }
      }
    });
  });

  /* 3. Hero Falsification Bench (real outputs verified by test/readme.test.ts) */
  const cases = {
    median: {
      cmd: "$ npx vitest run examples/median.test.ts",
      verdict: "VERDICT: WEAK",
      code: `await disprove(median, {
  given: [fc.array(fc.integer(), { minLength: 1 })],
  holds: {
    "splits the list in half": (m, xs) =>
      xs.filter((x) => x < m).length <= xs.length / 2 &&
      xs.filter((x) => x > m).length <= xs.length / 2,
  },
});`,
      outputHtml: `<span class="err">DisproveError: median passed 1000 inputs, but so did broken versions of it:
15 of 18 injected bugs were caught (83%, but even returning undefined goes unnoticed).</span>

<span class="dim">Everything still passed with the code changed like this:</span>
  <span class="dim">examples/median.ts:3</span>  sorted.length / 2  <span class="dim">→</span>  <span class="mut">sorted.length * 2</span>
  <span class="dim">examples/median.ts:4</span>  return sorted.length % 2 === 1 ? ...  <span class="dim">→</span>  <span class="mut">return undefined</span>
  <span class="dim">examples/median.ts:4</span>  sorted.length % 2 === 1  <span class="dim">→</span>  <span class="mut">true</span>

Tighten the checks so that these would fail, or widen the inputs to reach the code.`,
      caption:
        lang === "ja"
          ? "JavaScriptでは x < undefined が常に false のため、何も返さない関数でも中央値の教科書的定義を通過します。disprove は第2段階でこの穴を即座に暴きます。"
          : "In JavaScript, x < undefined is always false — so a median() returning undefined passes 1,000 inputs. Phase 2 catches the hole immediately.",
    },
    discount: {
      cmd: "$ npx vitest run examples/discount.test.ts",
      verdict: "VERDICT: DISPROVED",
      code: `await disprove(allocateDiscount, {
  given: [fc.array(fc.nat(100_000)), fc.nat(100_000)],
  holds: {
    "the total drops by exactly the discount": (after, prices, discount) =>
      sum(after) === Math.max(0, sum(prices) - discount),
  },
});`,
      outputHtml: `<span class="err">DisproveError: allocateDiscount broke a law: the total drops by exactly the discount</span>

  <span class="dim">call</span>      allocateDiscount([1,1], 1)
  <span class="dim">returned</span>  <span class="mut">[1,1]</span>
  <span class="dim">law</span>       (after, prices, discount) => sum(after) === Math.max(0, sum(prices) - discount)

Found after 0 passing inputs, simplified in 67 steps. Unless the law itself is wrong, fix the code. Then keep the input:
  <span class="dim">cases</span>  [[[1,1], 1]]
  <span class="dim">seed</span>   -325311304`,
      caption:
        lang === "ja"
          ? "1円の商品2つから1円引くと丸め誤差で割引が消滅。fast-check が最小反例 [1, 1], 1 まで67ステップで自動縮小します。"
          : "Two items at ¥1 with ¥1 off: rounding eats the entire discount. fast-check shrinks the counterexample down to [1,1], 1 in 67 steps.",
    },
    inventory: {
      cmd: "$ npx vitest run examples/inventory.test.ts",
      verdict: "VERDICT: DISPROVED",
      code: `await disproveModel({
  real: () => new Inventory(),
  model: () => ({ stock: 0, reserved: new Map<string, number>() }),
  actions: { restock, reserve, cancel },
  holds: { "stock agrees": (r, m) => r.stock === m.stock },
});`,
      outputHtml: `<span class="err">DisproveError: Inventory broke a law: reserve returns what the model says</span>

  <span class="dim">steps</span>     1. reserve("a", 0)
            2. cancel("a")
            3. reserve("a", 0)
  <span class="dim">returned</span>  <span class="mut">false</span>
  <span class="dim">expected</span>  true
  <span class="dim">model</span>     {"stock":0,"reserved":new Map([["a",0]])}`,
      caption:
        lang === "ja"
          ? "cancel() が予約マップからキーを消し忘れる状態バグを、3ステップの最短操作列として発見します。"
          : "Finds the shortest 3-step call sequence that exposes a forgotten delete() inside Inventory.cancel().",
    },
    audit: {
      cmd: "$ npx vitest run examples/discount.test.ts -t audit",
      verdict: "VERDICT: WEAK",
      code: `await audit(
  () => {
    expect(allocateDiscount([1000, 1000], 200)).toEqual([900, 900]);
    expect(allocateDiscount([1000, 3000], 400)).toEqual([900, 2700]);
  },
  { targets: [allocateDiscount], minScore: 0.9 },
);`,
      outputHtml: `<span class="err">DisproveError: allocateDiscount passed, but so did broken versions of it:
9 of 11 injected bugs were caught (81%, need 90%).</span>

<span class="dim">Everything still passed with the code changed like this:</span>
  <span class="dim">examples/discount.ts:5</span>  Math.floor(price * discount / total)  <span class="dim">→</span>  <span class="mut">Math.ceil(price * discount / total)</span>
  <span class="dim">examples/discount.ts:6</span>  0  <span class="dim">→</span>  <span class="mut">1</span>

Tighten the checks so that these would fail, or widen the inputs to reach the code.`,
      caption:
        lang === "ja"
          ? "既存のユニットテストをそのまま採点。まさに本物のバグが潜む5行目を、既存テストが見逃していることが一目で分かります。"
          : "Audits your existing expect() tests with zero rewrites and pinpoints line 5 — the exact line hiding the rounding bug.",
    },
  };

  const tabs = document.querySelectorAll(".bench-tab");
  const elCmd = document.getElementById("bench-cmd");
  const elVerdict = document.getElementById("bench-verdict");
  const elCode = document.getElementById("bench-code");
  const elOutput = document.getElementById("bench-output");
  const elCaption = document.getElementById("bench-caption");

  const renderBench = (key) => {
    const item = cases[key];
    if (!item || !elCmd || !elVerdict || !elCode || !elOutput || !elCaption) return;
    tabs.forEach((t) => t.setAttribute("aria-selected", String(t.getAttribute("data-case") === key)));
    elCmd.textContent = item.cmd;
    elVerdict.textContent = item.verdict;
    elCode.textContent = item.code;
    elOutput.innerHTML = item.outputHtml;
    elCaption.textContent = item.caption;
  };

  tabs.forEach((tab) => {
    tab.addEventListener("click", () => renderBench(tab.getAttribute("data-case")));
  });
  renderBench("median");

  /* 4. Signature Moment: Live V8 Twin Mutant Switchboard (real JS execution!) */
  const sampleInputs = [
    [10, -5, 7],
    [1, 2, 3, 4],
    [42],
    [-8, -2, 0, 9],
  ];

  // True reference implementation (peel) from examples/median.test.ts
  const peelRef = (xs) => {
    if (xs.length <= 2) return xs.reduce((a, b) => a + b, 0) / xs.length;
    const rest = [...xs];
    rest.splice(rest.indexOf(Math.min(...rest)), 1);
    rest.splice(rest.indexOf(Math.max(...rest)), 1);
    return peelRef(rest);
  };

  // Real median twin with live switches matching examples/median.ts
  const runMedianTwin = (xs, activeMutant) => {
    const sorted = [...xs].sort((a, b) => a - b);
    const middle = Math.floor(activeMutant === 1 ? sorted.length * 2 : sorted.length / 2);
    if (activeMutant === 2) return undefined;
    const isOdd = activeMutant === 3 ? true : sorted.length % 2 === 1;
    return isOdd ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  };

  const evalLaw = (mode, m, xs) => {
    if (mode === "weak") {
      return (
        xs.filter((x) => x < m).length <= xs.length / 2 &&
        xs.filter((x) => x > m).length <= xs.length / 2
      );
    }
    return Object.is(m, peelRef(xs));
  };

  let activeMutant = 2; // Start on the jaw-dropping `return undefined` switch
  let activeLaw = "weak";

  const mutantButtons = document.querySelectorAll("[data-mutant]");
  const lawButtons = document.querySelectorAll("[data-law]");
  const twinCodeEl = document.getElementById("twin-code");
  const probeBody = document.getElementById("probe-body");
  const probeVerdict = document.getElementById("probe-verdict");

  const renderSwitchboard = () => {
    if (!twinCodeEl || !probeBody || !probeVerdict) return;

    // Update each mutant row status badge based on actual execution across sampleInputs
    mutantButtons.forEach((btn) => {
      const id = Number(btn.getAttribute("data-mutant"));
      btn.setAttribute("aria-pressed", String(id === activeMutant));
      const allPass = sampleInputs.every((xs) => evalLaw(activeLaw, runMedianTwin(xs, id), xs));
      const badge = btn.querySelector(".mutant-status");
      if (badge) {
        badge.className = "mutant-status " + (allPass ? "survived" : "caught");
        badge.textContent = allPass
          ? lang === "ja" ? "見逃し (SURVIVED)" : "SURVIVED"
          : lang === "ja" ? "捕捉 (CAUGHT)" : "CAUGHT";
      }
    });

    lawButtons.forEach((btn) => {
      btn.setAttribute("aria-pressed", String(btn.getAttribute("data-law") === activeLaw));
    });

    // Render instrumented twin code with currently active switch highlighted
    const s1 = activeMutant === 1
      ? '<span class="hl">__disprove__(1) /* ON */ ? len * 2 : len / 2</span>'
      : "__disprove__(1) ? len * 2 : len / 2";
    const s2 = activeMutant === 2
      ? '<span class="hl">__disprove__(2) /* ON */ ? undefined :</span>'
      : "__disprove__(2) ? undefined :";
    const s3 = activeMutant === 3
      ? '<span class="hl">__disprove__(3) /* ON */ ? true : len % 2 === 1</span>'
      : "__disprove__(3) ? true : len % 2 === 1";

    twinCodeEl.innerHTML =
`function median_twin(xs) {
  const sorted = xs.toSorted((a, b) => a - b);
  const len = sorted.length;
  const mid = Math.floor(${s1});
  return ${s2}
    (${s3}
      ? sorted[mid]
      : (sorted[mid - 1] + sorted[mid]) / 2);
}`;

    // Execute live against sample inputs
    let failedCount = 0;
    probeBody.innerHTML = sampleInputs
      .map((xs) => {
        const out = runMedianTwin(xs, activeMutant);
        const ok = evalLaw(activeLaw, out, xs);
        if (!ok) failedCount++;
        const outText = out === undefined ? "undefined" : String(out);
        const statusColor = ok ? "var(--pass)" : "var(--signal)";
        const statusText = ok ? "true" : "false";
        return `<tr>
          <td><code>[${xs.join(", ")}]</code></td>
          <td><code>${outText}</code></td>
          <td><code>${peelRef(xs)}</code></td>
          <td style="color:${statusColor};font-weight:700">${statusText}</td>
        </tr>`;
      })
      .join("");

    if (activeMutant === 0) {
      probeVerdict.className = "probe-verdict good";
      probeVerdict.innerHTML =
        lang === "ja"
          ? `<strong>ORIGINAL (SWITCHES OFF)</strong> — 元の正しい実装です。上のミュータントスイッチを1つ押してバグを注入してみてください。`
          : `<strong>ORIGINAL (ALL SWITCHES OFF)</strong> — Unmutated function. Flip any mutant switch on the left to inject a bug in memory.`;
    } else if (failedCount === 0) {
      probeVerdict.className = "probe-verdict bad";
      probeVerdict.innerHTML =
        lang === "ja"
          ? `<strong>VERDICT: WEAK（見逃し発生）</strong> — 壊れた実装を流したのに、選択中の性質は全入力で <code>true</code> を返しました。<code>disprove</code> はこのテストを失格にします。右上の「参照仕様 (matches)」へ切り替えると即座に捕捉されます。`
          : `<strong>VERDICT: WEAK (BUG SURVIVED)</strong> — With mutant #${activeMutant} active, the broken twin still passed every input. <code>disprove</code> fails the test here. Switch the law above to <code>matches: peel</code> to see it caught.`;
    } else {
      probeVerdict.className = "probe-verdict good";
      probeVerdict.innerHTML =
        lang === "ja"
          ? `<strong>MUTANT CAUGHT（捕捉成功）</strong> — ${sampleInputs.length}件中 ${failedCount}件の入力で異常を検知しました。この性質はミュータント #${activeMutant} を見逃しません。`
          : `<strong>MUTANT CAUGHT</strong> — Failed on ${failedCount} of ${sampleInputs.length} sample inputs. This check kills mutant #${activeMutant}.`;
    }
  };

  mutantButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = Number(btn.getAttribute("data-mutant"));
      activeMutant = activeMutant === id ? 0 : id;
      renderSwitchboard();
    });
  });

  lawButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      activeLaw = btn.getAttribute("data-law") || "weak";
      renderSwitchboard();
    });
  });

  renderSwitchboard();
})();
