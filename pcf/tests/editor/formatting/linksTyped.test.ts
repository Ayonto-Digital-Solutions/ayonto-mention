/**
 * Writing in a link and next to it. Its brackets and its address are not shown,
 * so no key may leave a part of them behind, or take the address away while
 * some of the text is left.
 */
import { docOf, unmountAll } from "../support";
import { act, after, afterOne, fieldAt, marked, seen } from "./keys";

afterEach(unmountAll);

describe("Enter", () => {
    test.each([
        ["in the middle of an item", "- [Preis‖liste](…) mit", "- [Preis](…)\n- [‖liste](…) mit"],
        ["behind the first letter", "- a [P‖reis](…)", "- a [P](…)\n- [‖reis](…)"],
        ["in front of the text", "- eins\n- [‖Preis](…) mit", "- eins\n- \n- [‖Preis](…) mit"],
        ["behind the text", "- [Preis‖](…)", "- [Preis](…)\n- ‖"],
        ["behind the link", "- [Preis](…)‖", "- [Preis](…)\n- ‖"],
        ["in a heading", "# [Preis‖liste](…)", "# [Preis](…)\n[‖liste](…)"],
        ["in a link with bold text", "- [a **b‖c** d](…)", "- [a **b**](…)\n- [**‖c** d](…)"],
        ["in a link in bold text", "- **a [b‖c](…) d**", "- **a [b](…)**\n- **[‖c](…) d**"],
        ["in the middle of a paragraph, where a link may go on", "a [Preis‖liste](…) b", "a [Preis\n‖liste](…) b"],
        ["at the end of a link in a paragraph", "a [Preis‖](…)", "a [Preis](…)\n‖"],
        ["in front of a link in a paragraph", "Siehe [‖Preis](…) dort", "Siehe \n[‖Preis](…) dort"],
        ["at the end of a link in a quote", "> [Preis‖](…)", "> [Preis](…)\n> ‖"],
        ["in front of code in a link in bold text", "**[`‖ter`](…)** x", "\n**[`‖ter`](…)** x"],
        ["in the middle of code in a link in bold text", "**[`t‖er`](…)** x", "**[`t`](…)**\n**[`‖er`](…)** x"],
        ["at the end of code in a link", "> [`ter‖`](…) x", "> [`ter`](…)\n> ‖ x"],
        ["at the end of bold text in a link", "[ein **tag‖**](…) x", "[ein **tag**](…)\n‖ x"],
        ["over the text of a link in an item", "- [‖tag‖](…) x", "- \n-  ‖x"],
    ])("%s", (_where, before, expected) => {
        expect(afterOne(before, "Enter")).toBe(expected);
    });

    test("in a link that goes on over two lines, and a button for a list on the second", () => {
        expect(after("a [Preis‖liste](…) b", "Enter", "!list")).toBe("a [Preis](…)\n- [‖liste](…) b");
    });

    test("in a link that is written with a name for its address", () => {
        const view = fieldAt("- [Preis‖liste][p]\n\n[p]: https://example.com/a");
        act(view, "Enter");
        expect(marked(view)).toBe("- [Preis][p]\n- [‖liste][p]\n\n[p]: https://example.com/a");
    });
});

describe("what makes code or HTML of a link leaves it as it is", () => {
    test.each([
        ["a fourth blank in front of it", "   ‖[Preis](…) mehr", "' ", "    ‖[Preis](…) mehr"],
        ["a fourth blank in front of bold text", "   ‖**Preis** mehr", "' ", "    ‖**Preis** mehr"],
        ["the third backtick above a link over two lines", "``‖\n\na [Preis\nliste](…) b", "'`", "```‖\n\na [Preis\nliste](…) b"],
        ["the third tilde above it", "~~‖\n\na [Preis\nliste](…) b", "'~", "~~~‖\n\na [Preis\nliste](…) b"],
        ["a comment that begins above it", "<!-‖\na [Preis\nliste](…) b", "'-", "<!--‖\na [Preis\nliste](…) b"],
        ["a fence that is no longer closed", "```\nx\n```‖\n\na [Preis\nliste](…) b", "Backspace", "```\nx\n``‖\n\na [Preis\nliste](…) b"],
        ["the third backtick above bold text over two lines", "``‖\n\na **b\nc** d", "'`", "```‖\n\na **b\nc** d"],
        ["the third backtick above a line break", "``‖\n\na\\\nb", "'`", "```‖\n\na\\\nb"],
    ])("%s", (_what, before, key, expected) => {
        expect(afterOne(before, key)).toBe(expected);
    });

    test("and so does what is pasted in front of it", () => {
        expect(after("a ‖[Preis](…) mehr", "§x\n\n    ")).toBe("a x\n\n    ‖[Preis](…) mehr");
    });

    test("but nothing is left of one whose text a comment was pasted over", () => {
        expect(afterOne("‖[a](…)[b‖](https://example.org/)", "§<!--")).toBe("<!--‖");
    });

    test("and it is a link again once the code is closed", () => {
        const view = fieldAt("``‖\n\na [Preis\nliste](…) b");
        act(view, "'`");
        act(view, "Enter");
        act(view, "'`");
        act(view, "'`");
        act(view, "'`");
        expect(marked(view)).toBe("```\n```‖\n\na [Preis\nliste](…) b");
        expect(seen(view).slice(-2)).toEqual(["a Preis", "liste b"]);
    });
});

describe("signs that would make something else of a link", () => {
    test.each([
        ["an exclamation mark in front of it", "Hallo‖[Preis](…)", "'!", "Hallo\\!‖[Preis](…)", "Hallo!Preis"],
        ["one in front of a link in bold text", "a **‖[tag](…)**", "'!", "a **\\!‖[tag](…)**", "a !tag"],
        ["one that comes to stand there", "a !‖x[tag](…)", "Delete", "a \\!‖[tag](…)", "a !tag"],
        ["one that is a character already", "a \\!‖x[tag](…)", "Delete", "a \\!‖[tag](…)", "a !tag"],
        ["one in front of a link with a bracket typed over its text", "a \\![‖tag‖](…)", "']", "a \\![\\]‖](…)", "a !]"],
        ["a caret at the start of its text", "[‖tag](…)", "'^", "[\\^‖tag](…)", "^tag"],
        ["an exclamation mark over the end of one, in front of the next", "‖a [b‖](…)[tag](https://example.org/)", "'!", "\\!‖[tag](https://example.org/)", "!tag"],
        ["one over the line break in front of it", "a\\‖\n‖[tag](…)", "'!", "a\\!‖[tag](…)", "a!tag"],
        ["a backslash in front of it", "a ‖[tag](…) b", "'\\", "a \\\\‖[tag](…) b", "a \\tag b"],
        ["a backslash in front of a bold one", "a ‖**[tag](…)** b", "'\\", "a \\\\‖**[tag](…)** b", "a \\tag b"],
        ["one that comes to stand there", "a \\‖x[tag](…)", "Delete", "a \\\\‖[tag](…)", "a \\tag"],
        ["one that is a character already", "a \\\\‖x[tag](…)", "Delete", "a \\\\‖[tag](…)", "a \\tag"],
        ["an address pasted in front of it", "a ‖[tag](…)", "§https://example.net/neu", "a https://example.net/neu‖ [tag](…)", "a https://example.net/neu tag"],
        ["an address without the blank behind it", "https://example.net/neu ‖[tag](…)", "Backspace", "https://example.net/neu‖ [tag](…)", "https://example.net/neu tag"],
        ["an address, up to the middle of it", "https://example.net/neu‖ und [t‖ag](…)", "Delete", "https://example.net/neu‖ [ag](…)", "https://example.net/neu ag"],
        ["a letter typed there", "https://example.net/neu‖ und [t‖ag](…)", "'x", "https://example.net/neux‖ [ag](…)", "https://example.net/neux ag"],
        ["a word pasted there", "https://example.net/neu‖ und [t‖ag](…)", "§er", "https://example.net/neuer‖ [ag](…)", "https://example.net/neuer ag"],
        ["an address in front of one with bold text", "https://example.net/neu ‖[**tag**](…)", "Backspace", "**https://example.net/neu‖ [tag](…)**", "https://example.net/neu tag"],
        ["an address, up to the middle of bold text in it", "https://example.net/neu‖ und [**t‖ag**](…)", "Delete", "**https://example.net/neu‖ [ag](…)**", "https://example.net/neu ag"],
        ["an exclamation mark between an address and it", "https://example.net/neu‖ und ‖[tag](…)", "'!", "https://example.net/neu!‖ [tag](…)", "https://example.net/neu! tag"],
        ["the same with a backslash that is pasted along", "https://example.net/neu‖ und ‖[tag](…)", "§\\!", "https://example.net/neu\\!‖ [tag](…)", "https://example.net/neu\\! tag"],
        ["an address, and a bracket that is a character there", "https://example.net/neu‖ und [t‖ag \\[ b](…)", "Delete", "https://example.net/neu‖ [ag \\[ b](…)", "https://example.net/neu ag [ b"],
        ["one in front of what is left of it", "a ‖und [t‖ag](…)", "'!", "a \\!‖[ag](…)", "a !ag"],
    ])("%s", (_what, before, key, expected, shown) => {
        const view = fieldAt(before);
        act(view, key);
        expect(marked(view)).toBe(expected);
        expect(seen(view)).toEqual([shown]);
    });
});

test("an address in front of an image leaves that one, too", () => {
    const image = "![Foto](https://example.com/b.png)";
    expect(after(`https://example.net/neu ‖${image}`, "Backspace")).toBe(`https://example.net/neu‖ ${image}`);
    expect(after(`https://example.net/neu‖ und ‖${image}`, "Delete")).toBe(`https://example.net/neu‖ ${image}`);
    expect(after(`https://example.net/neu‖ und [t‖ag ${image} b](…)`, "Delete")).toBe(`https://example.net/neu‖ [ag ${image} b](…)`);
});

test("a backslash in front of a link is one character: what follows stands behind it, and one key deletes it", () => {
    expect(after("a ‖[tag](…)", "'\\x")).toBe("a \\\\x‖[tag](…)");
    expect(after("a ‖[tag](…)", "'\\", "Backspace")).toBe("a ‖[tag](…)");
    expect(afterOne("a ‖[tag](…)", "'\\")).toBe("a \\\\‖[tag](…)");
});

test("the backslash that was added goes again where the text in front of the link becomes code", () => {
    expect(after("`a \\‖x[tag](…)", "Delete")).toBe("`a \\\\‖[tag](…)");
    expect(after("`a \\‖x[tag](…)", "Delete", "'`")).toBe("`a \\`‖[tag](…)");
});

test("in the source, and in code, a backslash in front of a link is what was typed", () => {
    const view = fieldAt("a ‖[tag](…)", { mode: "source" });
    act(view, "'\\");
    expect(marked(view)).toBe("a \\‖[tag](…)");
    expect(after("`a ‖`[tag](…)", "'\\")).toBe("`a \\‖`[tag](…)");
});

describe("a link without any text left goes with its address", () => {
    test.each([
        ["[t](…)‖", "Backspace", "‖"],
        ["a [t](…)‖ b", "Backspace", "a ‖ b"],
        ["a [‖t](…) b", "Delete", "a ‖ b"],
        ["a ‖[t](…) b", "Delete", "a ‖ b"],
        ["a [Tag](…)‖ b", "Ctrl+Backspace", "a ‖ b"],
        ["a ‖[Tag](…) b", "Ctrl+Delete", "a ‖ b"],
        ["a [‖Tag‖](…) b", "Delete", "a ‖ b"],
        ["a [**‖Tag‖**](…) b", "Backspace", "a ‖ b"],
        ["a **[‖Tag‖](…)** b", "Backspace", "a ‖ b"],
        ["- [‖Tag‖](…)", "Backspace", "- ‖"],
        ["#‖ [Tag](…)‖\na", "Delete", "‖\na"],
    ])("%s and %s", (before, key, expected) => {
        expect(afterOne(before, key)).toBe(expected);
    });
});

describe("a selection over the edge of a link", () => {
    test.each([
        ["from the middle to behind it", "[a‖b](…) c‖", "Backspace", "[a‖](…)"],
        ["from in front of it to the middle", "‖x [a‖b](…) c", "Delete", "‖[b](…) c"],
        ["its text and the end of it", "x [‖ab](…)‖ c", "Delete", "x ‖ c"],
        ["the start of it and its text", "x ‖[ab‖](…) c", "Delete", "x ‖ c"],
        ["from one item to another", "- [a‖b](…)\n- Te‖xt", "Delete", "- [a‖](…)xt"],
        ["from one link into another", "[a‖b](…) x [c‖d](https://example.org/)", "Delete", "[a‖](…)[d](https://example.org/)"],
        ["typed over from the middle to behind it", "x [a‖b](…) c‖", "'z", "x [az‖](…)"],
        ["typed over from in front of it", "Te‖xt [a‖b](…)", "'z", "Tez‖[b](…)"],
        ["pasted over from in front of it", "Te‖xt [a‖b](…)", "§neu", "Teneu‖[b](…)"],
        ["pasted over from the middle", "x [a‖b](…) c‖", "§neu", "x [aneu‖](…)"],
        ["its text, typed over", "Siehe [‖Preis‖](…) dazu", "'Neu", "Siehe [Neu‖](…) dazu"],
        ["the start of it and its text, typed over", "Siehe ‖[Preis‖](…) dazu", "'Neu", "Siehe [Neu‖](…) dazu"],
        ["its text and the end of it, typed over", "Siehe [‖Preis](…)‖ dazu", "'Neu", "Siehe [Neu‖](…) dazu"],
        ["all of it, typed over", "Siehe ‖[Preis](…)‖ dazu", "'Neu", "Siehe [Neu‖](…) dazu"],
        ["all of it with bold around it, typed over", "- ‖**[Preis](…)**‖", "'Neu", "- **[Neu‖](…)**"],
        ["all of it, pasted over", "Siehe ‖[Preis](…)‖ dazu", "§Neu", "Siehe [Neu‖](…) dazu"],
        ["its text, with an address pasted over it", "a [‖b‖](…) c", "§https://example.org/neu", "a https://example.org/neu‖ c"],
        ["all of it, with an address pasted over it", "a ‖[b](…)‖ c", "§www.example.org", "a www.example.org‖ c"],
        ["its text, with a mail address pasted over it", "a [‖b‖](…) c", "§kontakt@example.org", "a kontakt@example.org‖ c"],
        ["its text, with the name of a file pasted over it", "a [‖b‖](…) c", "§Preis.pdf", "a [Preis.pdf‖](…) c"],
        ["it and a letter next to it, typed over", "a‖ [b](…)‖ c", "'z", "az‖ c"],
        ["it and another one, typed over", "a ‖[b](…) [c](…)‖ d", "'z", "a z‖ d"],
        ["all there is in the field, typed over", "‖[Preis](…)‖", "'z", "z‖"],
        ["Enter from in front of it", "Te‖xt [a‖b](…)", "Enter", "Te\n[‖b](…)"],
        ["Enter from the middle", "[a‖b](…) c‖", "Enter", "[a](…)\n‖"],
    ])("%s", (_what, before, key, expected) => {
        expect(afterOne(before, key)).toBe(expected);
    });

    test("a word in the text of a link that has an asterisk in it keeps that", () => {
        const text = "[Kolleg*innen](https://example.com/?a=1&b=2_3)";
        for (const [before, step, expected] of [
            [`- a ${text} b‖ c`, "Enter", `- a ${text} b\n- ‖c`],
            [`**a ${text} ‖b** c`, "§x\n\ny", `**a ${text} x**\n\n**y‖b** c`],
            [`- ${text.replace("inn", "inn‖")} b`, "Enter", "- [Kolleg*inn](https://example.com/?a=1&b=2_3)\n- [‖en](https://example.com/?a=1&b=2_3) b"],
        ] as const) {
            const view = fieldAt(before);
            act(view, step);
            expect(marked(view)).toBe(expected);
        }
    });

    test("an address that stands in the text as it is stays one", () => {
        const address = "https://example.com/?id=5&x=a_b*c";
        for (const [before, step, expected] of [
            [`- **x ${address} ‖y**`, "Enter", `- **x ${address}**\n- **‖y**`],
            [`- **x ${address} ‖y** [a‖b](https://example.com/a_b)`, "Backspace", `- **x ${address}** ‖[b](https://example.com/a_b)`],
            [`x ‖${address}‖ y*z`, "!bold", `x **‖${address}‖** y*z`],
        ] as const) {
            const view = fieldAt(before);
            act(view, step);
            expect(marked(view)).toBe(expected);
        }
    });
});

describe("next to a link", () => {
    test.each([
        ["Ctrl and Backspace take the word and the link", "a [tag](…) ‖b", "Ctrl+Backspace", "a ‖b"],
        ["Ctrl and Delete take the blank and the link", "a‖ [tag](…) b", "Ctrl+Delete", "a‖ b"],
        ["Ctrl and Backspace leave the other words of it", "a [ein tag](…) ‖b", "Ctrl+Backspace", "a [ein](…) ‖b"],
        ["Backspace in front of it takes the sign of an item", "- [‖tag](…)", "Backspace", "[‖tag](…)"],
        ["Backspace in front of it joins the lines", "a\n[‖tag](…)", "Backspace", "a[‖tag](…)"],
        ["brackets typed into it are characters", "[ta‖g](…)", "']", "[ta\\]‖g](…)"],
        ["Backspace behind one that ends with a line break takes that out of it", "[ein\ntag\n](…)‖ b", "Backspace", "[ein](…)\n[tag](…)\n‖ b"],
        ["a hash in front of one over two lines makes a heading of the first", "‖ [ein\ntag](…)", "'#", "#‖ [ein](…)\n[tag](…)"],
        ["a link pasted into it stands between two pieces", "[ta‖g](…)", "§[neu](https://example.org/)", "[ta](…)[neu](https://example.org/)‖[g](…)"],
    ])("%s", (_what, before, key, expected) => {
        expect(afterOne(before, key)).toBe(expected);
    });

    test("no sign and no address is seen whatever is done", () => {
        for (const [before, key] of [
            ["- [Preis‖liste](…) mit", "Enter"],
            ["a [t](…)‖ b", "Backspace"],
            ["[a‖b](…) c‖", "Backspace"],
            ["a [tag](…) ‖b", "Ctrl+Backspace"],
        ] as const) {
            const view = fieldAt(before);
            act(view, key);
            expect(seen(view).join("\n")).not.toMatch(/[[\]()]|https/);
        }
    });

    test("code goes into the text of a link, and its address stays one", () => {
        expect(after("‖[u **v**](…)‖", "!code")).toBe("‖[`u v`](…)‖");
        expect(after("‖[u v](…)‖", "!code", "!code")).toBe("‖[u v](…)‖");
        expect(after("‖a [b](…) c‖", "!code")).toBe("`‖a` [`b`](…) `c‖`");
        expect(after("‖a [b](…) c‖", "!code", "!code")).toBe("‖a [b](…) c‖");
    });
});

test("in the source a link is made of characters like any other", () => {
    for (const [before, key, expected] of [
        ["- [Preis‖liste](https://example.com/)", "Enter", "- [Preis\n- liste](https://example.com/)"],
        ["[a‖b](https://example.com/) c", "Backspace", "[b](https://example.com/) c"],
        ["[t‖](https://example.com/)", "Backspace", "[](https://example.com/)"],
        ["[ab](https://example.com/)‖", "Backspace", "[ab](https://example.com/"],
        ["‖ **a\nb**", "'#", "# **a\nb**"],
    ] as const) {
        const view = fieldAt(before, { mode: "source" });
        act(view, key);
        expect(docOf(view)).toBe(expected);
    }
});

describe("what is in the address makes no difference", () => {
    const PLAIN = "https://example.com/";
    const ADDRESSES = [
        "https://example.com/?id=5",
        "https://example.com/a_b",
        "https://example.com/?x=*y*",
        "https://example.com/?x=**y**&z=~~a~~",
        "https://example.com/?a==b==c",
        "https://example.com/a_(b)",
        "<https://example.com/a b_c=d>",
        'https://example.com/a_b "A *title* with a=b"',
    ];
    const run = (address: string, before: string, steps: readonly string[]): readonly string[] => {
        const view = fieldAt(before.split("(A)").join(`(${address})`));
        steps.forEach((step) => {
            act(view, step);
        });
        return [marked(view), ...seen(view)].map((text) => text.split(`(${address})`).join("(A)"));
    };

    test.each([
        ["- a [Pr‖eis](A) b", "Enter"],
        ["**[t‖er](A)** x", "Enter"],
        ["- *a [`t‖er`](A) b* x", "Enter"],
        ["a [T‖](A) b", "Backspace"],
        ["- [‖tag](A)", "Backspace"],
        ["**[a‖b](A) c**", "§x\n\ny"],
        ["a [b‖c](A) d", "Enter", "!list"],
    ])("%s and %s", (before, ...steps) => {
        const expected = run(PLAIN, before, steps);
        expect(ADDRESSES.map((address) => run(address, before, steps))).toEqual(ADDRESSES.map(() => expected));
    });
});
