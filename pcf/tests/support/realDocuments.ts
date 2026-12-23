/**
 * Long documents in the markup that Word, Excel, Outlook, Google Docs and the
 * browsers put on the clipboard.
 *
 * Rebuilt by hand after the form of such markup, with invented content. They
 * are no recordings: how often real documents use a format, and how long they
 * are, has to be looked at in the programs themselves.
 */

export interface RealDocument {
    readonly name: string;
    /** The document, filled with its parts until it is nearly `length` characters long. */
    readonly build: (length: number) => string;
    /** What its Markdown ends with. */
    readonly ends: string;
}

const END = "The last line.";

/** Repeats the parts in turn between a beginning and an end, for as long as they fit. */
function filled(start: string, parts: readonly ((index: number) => string)[], end: string): (length: number) => string {
    return (length) => {
        const written = [start];
        let left = length - start.length - end.length;
        for (let index = 0; ; index += 1) {
            const part = (parts[index % parts.length] as (index: number) => string)(index);
            if (part.length > left) {
                return written.join("") + end;
            }
            written.push(part);
            left -= part.length;
        }
    };
}

const WORD_HEAD =
    '<html xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">\n' +
    '<head>\n<meta http-equiv=Content-Type content="text/html; charset=utf-8">\n<meta name=Generator content="Microsoft Word 15">\n' +
    '<link rel=File-List href="file:///C:/Temp/msohtmlclip1/01/clip_filelist.xml">\n' +
    "<!--[if gte mso 9]><xml>\n <w:WordDocument>\n  <w:View>Normal</w:View>\n  <w:Zoom>0</w:Zoom>\n </w:WordDocument>\n</xml><![endif]-->" +
    `<!--[if gte mso 9]><xml>\n <w:LatentStyles DefLockedState="false" LatentStyleCount="376">\n${Array.from(
        { length: 376 },
        (_, index) => `  <w:LsdException Locked="false" Priority="${index % 100}" Name="Style ${index}"/>\n`
    ).join("")} </w:LatentStyles>\n</xml><![endif]-->\n` +
    '<style>\n<!--\n /* Font Definitions */\n @font-face\n\t{font-family:"Cambria Math";\n\tpanose-1:2 4 5 3 5 4 6 3 2 4;}\n' +
    " p.MsoNormal, li.MsoNormal, div.MsoNormal\n\t{margin:0cm;\n\tfont-size:11.0pt;}\n-->\n</style>\n" +
    "<!--[if gte mso 10]>\n<style>\n table.MsoNormalTable\n\t{mso-style-name:\"Table Normal\";}\n</style>\n<![endif]-->\n" +
    "</head>\n<body lang=EN-GB style='tab-interval:35.4pt;word-wrap:break-word'>\n<!--StartFragment-->\n";

const WORD_PARTS = [
    (index: number) =>
        `<h2><a name="_Toc${100000000 + index}"></a><a name="_Part${index}"></a><span lang=EN-GB style='mso-ansi-language:EN-GB'>Part ${index}<o:p></o:p></span></h2>\n`,
    () =>
        "<p class=MsoNormal><span lang=EN-GB style='mso-ansi-language:EN-GB'>Some words, then </span><b style='mso-bidi-font-weight:normal'><span lang=EN-GB style='color:#C00000'>bold</span></b>" +
        "<span lang=EN-GB>, </span><i style='mso-bidi-font-style:normal'><span lang=EN-GB>slanted</span></i><span lang=EN-GB>, </span>" +
        "<b><i><span lang=EN-GB>both</span></i></b><span lang=EN-GB>, </span><u><span lang=EN-GB>underlined</span></u><span lang=EN-GB>, </span>" +
        "<s><span lang=EN-GB>struck</span></s><span lang=EN-GB>.<o:p></o:p></span></p>\n",
    (index: number) =>
        "<p class=MsoListParagraphCxSpMiddle style='margin-left:36.0pt;mso-add-space:auto;text-indent:-18.0pt;mso-list:l0 level1 lfo1'>" +
        "<![if !supportLists]><span style='font-family:Symbol;mso-fareast-font-family:Symbol;mso-bidi-font-family:Symbol'><span style='mso-list:Ignore'>·" +
        `<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; </span></span></span><![endif]>Point ${index}<o:p></o:p></p>\n`,
    (index: number) =>
        `<p class=MsoNormal>See <a href="https://example.com/page/${index}"><span style='color:#0563C1'>the page</span></a> and ` +
        `<b><!--[if gte vml 1]><v:shape id="Picture_${index}" type="#_x0000_t75" style='width:100pt;height:50pt'><v:imagedata src="file:///C:/Temp/image001.png" o:title="a"/></v:shape><![endif]-->` +
        `<![if !vml]><img width=133 height=67 src="file:///C:/Temp/image002.png" v:shapes="Picture_${index}"><![endif]>below</b>.<o:p></o:p></p>\n`,
    () =>
        "<table class=MsoTableGrid border=1 cellspacing=0 cellpadding=0 style='border-collapse:collapse;border:none;mso-border-alt:solid windowtext .5pt'>\n" +
        " <tr style='mso-yfti-irow:0;mso-yfti-firstrow:yes'>\n  <td width=301 valign=top style='width:225.4pt;border:solid windowtext 1.0pt;padding:0cm 5.4pt 0cm 5.4pt'>\n" +
        "  <p class=MsoNormal><b>Item<o:p></o:p></b></p>\n  </td>\n  <td width=301 valign=top style='width:225.4pt;border:solid windowtext 1.0pt'>\n  <p class=MsoNormal><b>Value<o:p></o:p></b></p>\n  </td>\n </tr>\n" +
        " <tr>\n  <td width=301 valign=top>\n  <p class=MsoNormal>One<o:p></o:p></p>\n  </td>\n  <td width=301 valign=top>\n  <p class=MsoNormal>10<o:p></o:p></p>\n  </td>\n </tr>\n</table>\n",
];

/** The formats Excel gives a part of a cell: one `font` with a class for each. */
const EXCEL_FONTS = 12;

const EXCEL_ROW = (index: number): string =>
    ` <tr height=20 style='height:15.0pt'>\n  <td height=20 class=xl65 align=right style='height:15.0pt'>${index}</td>\n` +
    Array.from({ length: 6 }, (_, column) => `  <td class=xl${66 + column}>Text ${column}</td>\n`).join("") +
    `  <td class=xl72>a <font class="font${5 + (index % EXCEL_FONTS)}">part</font><font class="font0"> of it</font></td>\n </tr>\n`;

const OUTLOOK_MESSAGE = (index: number): string =>
    "<div><div style='border:none;border-top:solid #E1E1E1 1.0pt;padding:3.0pt 0cm 0cm 0cm'><p class=MsoNormal><b><span lang=EN-US style='mso-fareast-language:EN-GB'>From:</span></b>" +
    `<span lang=EN-US> Alex Example &lt;alex@example.com&gt; <br><b>Sent:</b> Monday, 5 January 2026 09:${10 + (index % 50)}<br><b>To:</b> Team Example &lt;team@example.com&gt;<br><b>Subject:</b> Offer ${index}<o:p></o:p></span></p></div></div>` +
    "<p class=MsoNormal><o:p>&nbsp;</o:p></p>" +
    "<p class=MsoNormal><font size=2 color=\"#1F497D\" face=Calibri><span style='font-size:11.0pt;font-family:\"Calibri\",sans-serif;color:#1F497D'>Hello,<o:p></o:p></span></font></p>" +
    `<p class=MsoNormal><font size=2 face=Arial><span style='font-size:10.0pt'>about number <strong><span style='font-family:"Arial",sans-serif'>${index}</span></strong>: <em><u>see below</u></em>.<o:p></o:p></span></font></p>` +
    "<p class=MsoNormal><span style='font-size:10.0pt'>Kind regards<br><b>Alex Example</b><br>Example Ltd<br>Mail: <a href=\"mailto:alex@example.com\" title=\"mailto:alex@example.com\"><span style='color:#0563C1'>alex@example.com</span></a><o:p></o:p></span></p>";

const DOCS_SPAN =
    "font-size:11pt;font-family:Arial,sans-serif;color:#000000;background-color:transparent;font-weight:400;font-style:normal;font-variant:normal;text-decoration:none;vertical-align:baseline;white-space:pre;white-space:pre-wrap;";

const PAGE_STYLE = (display: string): string =>
    `box-sizing: border-box; ${display}color: rgb(31, 35, 40); font-family: -apple-system, &quot;system-ui&quot;, sans-serif; font-size: 16px; font-style: normal; letter-spacing: normal; text-align: start;`;

export const REAL_DOCUMENTS: readonly RealDocument[] = [
    {
        name: "Word",
        build: filled(WORD_HEAD, WORD_PARTS, `<p class=MsoNormal>${END}<o:p></o:p></p>\n<!--EndFragment-->\n</body>\n</html>\n`),
        ends: END,
    },
    {
        name: "Excel",
        build: filled(
            '<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">\n<head>\n<meta name=ProgId content=Excel.Sheet>\n' +
                "<style>\n<!--table\n\t{mso-displayed-decimal-separator:\"\\.\";}\n.font5\n\t{color:red;\n\tfont-weight:700;}\ntd\n\t{padding-top:1px;\n\tmso-ignore:padding;}\n.xl65\n\t{text-align:center;}\n-->\n</style>\n</head>\n" +
                "<body link=\"#0563C1\" vlink=\"#954F72\">\n<table border=0 cellpadding=0 cellspacing=0 width=512 style='border-collapse:collapse;width:384pt'>\n<!--StartFragment-->\n" +
                " <col width=64 span=8 style='width:48pt'>\n",
            [EXCEL_ROW],
            ` <tr height=20>\n${"  <td>a</td>\n".repeat(7)}  <td>${END}</td>\n </tr>\n<!--EndFragment-->\n</table>\n</body>\n</html>\n`
        ),
        ends: `${END} |`,
    },
    {
        name: "Outlook, a long conversation",
        build: filled("<div class=WordSection1>", [OUTLOOK_MESSAGE], `<p class=MsoNormal>${END}<o:p></o:p></p></div>`),
        ends: END,
    },
    {
        name: "Outlook, messages quoted inside one another",
        build: (length) => {
            // Eight levels, each with its share of the messages.
            const level = filled("<blockquote style='margin-top:5.0pt;margin-bottom:5.0pt'><div>", [OUTLOOK_MESSAGE], "");
            const end = `<p>${END}</p>`;
            const closing = "</div></blockquote>";
            const share = Math.floor((length - end.length) / 8) - closing.length;
            return level(share).repeat(8) + end + closing.repeat(8);
        },
        ends: END,
    },
    {
        name: "Google Docs",
        build: filled(
            "<meta charset='utf-8'><meta charset=\"utf-8\"><b style=\"font-weight:normal;\" id=\"docs-internal-guid-00000000-0000-0000-0000-000000000000\">",
            [
                (index) => `<h2 dir="ltr" style="line-height:1.38;margin-top:18pt;margin-bottom:6pt;"><span style="${DOCS_SPAN}">Part ${index}</span></h2>`,
                () =>
                    `<p dir="ltr" style="line-height:1.38;margin-top:0pt;margin-bottom:0pt;"><span style="${DOCS_SPAN}">Some words and </span><span style="${DOCS_SPAN.replace("weight:400", "weight:700")}">bold ones</span></p><br />`,
                (index) =>
                    `<ul style="margin-top:0;margin-bottom:0;padding-inline-start:48px;"><li dir="ltr" style="list-style-type:disc;" aria-level="1"><p dir="ltr" role="presentation"><span style="${DOCS_SPAN}">Point ${index}</span></p></li></ul>`,
                (index) =>
                    `<p dir="ltr"><a href="https://example.com/${index}" style="text-decoration:none;"><span style="${DOCS_SPAN}">a link</span></a></p>`,
            ],
            `<p dir="ltr"><span>${END}</span></p></b><br class="Apple-interchange-newline">`
        ),
        ends: END,
    },
    {
        name: "a web page with the styles the browser writes into it",
        build: filled(
            "<meta charset='utf-8'>",
            [
                (index) => `<h3 style="${PAGE_STYLE("margin-top: 24px; ")}">Part ${index}</h3>`,
                (index) =>
                    `<p style="${PAGE_STYLE("margin-top: 0px; ")}">Call <code style="${PAGE_STYLE("padding: 0.2em 0.4em; ")}">run(${index})</code> <strong style="box-sizing: border-box; font-weight: 600;">before</strong> ` +
                    `<em style="box-sizing: border-box;">anything</em> else, see <a href="https://example.com/${index}" style="box-sizing: border-box; color: rgb(9, 105, 218);">` +
                    '<svg viewBox="0 0 16 16" width="16" height="16"><title>Link</title><path d="M7.775 3.275a.75.75 0 0 0 1.06 1.06l1.25-1.25"></path></svg><span>the page</span></a>.</p>',
                (index) => `<ul style="${PAGE_STYLE("padding-left: 2em; ")}"><li style="box-sizing: border-box;">Point ${index}</li></ul>`,
                (index) =>
                    `<a href="https://example.com/card/${index}" style="display: block;"><div style="box-sizing: border-box;"><h4 style="box-sizing: border-box;">Card</h4><p style="box-sizing: border-box;">with <b>text</b></p></div></a>`,
                (index) =>
                    `<p style="box-sizing: border-box;"><a href="https://example.com/picture/${index}"><picture><source srcset="https://example.com/${index}.webp" type="image/webp"><img src="https://example.com/${index}.png" alt="A picture"></picture></a> ` +
                    `<a href="https://example.com/buy/${index}"><button type="button">Open</button></a> <a href="https://example.com/time/${index}"><relative-time>today</relative-time></a></p>`,
            ],
            `<p>${END}</p><br class="Apple-interchange-newline">`
        ),
        ends: END,
    },
    {
        name: "a web page with hardly any attributes",
        build: filled(
            "",
            [
                (index) => `<p>Some <b>bold</b> and <i>slanted</i> words, <a href="/a/${index}">a link</a> and <code>code</code>.</p>\n`,
                (index) => `<ul><li><a href="/b/${index}">One</a></li><li><i class="icon icon-${index % 6}"></i> Two</li></ul>\n`,
                () => "<table><tbody><tr><td><b>a</b></td><td>b</td></tr></tbody></table>\n",
            ],
            `<p>${END}</p>`
        ),
        ends: END,
    },
];
