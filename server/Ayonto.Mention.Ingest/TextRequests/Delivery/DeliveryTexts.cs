using System;
using System.Collections.Generic;
using System.Text;

namespace Ayonto.Mention.Ingest.TextRequests
{
    /// <summary>What stands in the placeholders of a text (contract §10.3).</summary>
    public sealed class DeliveryNames
    {
        public string Actor { get; set; }

        /// <summary>The name of the record, or whatever stands in for it.</summary>
        public string Record { get; set; }

        public string Table { get; set; }

        public string Field { get; set; }
    }

    /// <summary>
    /// The texts of a message (contract §10.3): the one of the settings or the default in
    /// the language of the recipient, the placeholders replaced, cut to its limit. All of
    /// this is plain text and none of it asks the platform for anything.
    /// </summary>
    public static class DeliveryTexts
    {
        /// <summary>The primary languages of German and English: the lower ten bits of an LCID.</summary>
        private const int PrimaryLanguageMask = 0x3FF;
        private const int German = 0x07;
        private const int English = 0x09;

        private const string SettingsPrefix = "mentions.";
        private const string Body = "body";
        private const string Open = "{{";
        private const string Close = "}}";
        private const char Ellipsis = '…';

        /// <summary>Whether the texts are German. Every other language, and none, means English.</summary>
        public static bool IsGerman(int? languageId)
        {
            return languageId.HasValue && (languageId.Value & PrimaryLanguageMask) == German;
        }

        /// <summary>The caption of the one action of a notification. No setting changes it.</summary>
        public static string ActionText(bool german)
        {
            return german ? DeliverySpecs.InAppActionGerman : DeliverySpecs.InAppActionEnglish;
        }

        /// <summary>
        /// A display name: in the language of the text, else in the base language, else the
        /// logical name. `languageId` is the language of the recipient, which decides on the
        /// language of the text. `baseLanguage` is asked only if it is needed.
        /// </summary>
        public static string Label(
            IReadOnlyDictionary<int, string> labels,
            int? languageId,
            Func<int?> baseLanguage,
            string logicalName)
        {
            string name = InTextLanguage(labels, languageId);
            if (name == null)
            {
                int? language = baseLanguage();
                string found;
                if (language.HasValue
                    && labels != null
                    && labels.TryGetValue(language.Value, out found)
                    && !string.IsNullOrEmpty(found))
                {
                    name = found;
                }
            }

            return name ?? logicalName;
        }

        /// <summary>One of the texts <see cref="Of"/> delivers.</summary>
        public static string Field(IReadOnlyList<KeyValuePair<string, string>> texts, string name)
        {
            foreach (KeyValuePair<string, string> text in texts)
            {
                if (string.Equals(text.Key, name, StringComparison.Ordinal))
                {
                    return text.Value;
                }
            }

            throw new ArgumentException("not a text of this channel", nameof(name));
        }

        /// <summary>The texts of one channel, by field and in the order of the contract.</summary>
        public static IReadOnlyList<KeyValuePair<string, string>> Of(
            string channel,
            Func<string, string> setting,
            bool german,
            DeliveryNames names)
        {
            var texts = new List<KeyValuePair<string, string>>();
            foreach (KeyValuePair<string, IReadOnlyList<string>> known in DeliverySpecs.TextFields)
            {
                if (!string.Equals(known.Key, channel, StringComparison.Ordinal))
                {
                    continue;
                }

                foreach (string field in known.Value)
                {
                    string path = SettingsPrefix + channel + "." + field;
                    string template = setting(path);
                    string text = Fill(string.IsNullOrEmpty(template) ? Default(path, german) : template, names);
                    if (!string.Equals(field, Body, StringComparison.Ordinal))
                    {
                        text = OnOneLine(text);
                    }

                    texts.Add(new KeyValuePair<string, string>(field, Cut(text, LimitOf(channel + "." + field))));
                }
            }

            return texts;
        }

        /// <summary>
        /// Replaces the placeholders in one pass from left to right. What was put in is
        /// not read again, and a placeholder nobody knows stays as it is.
        /// </summary>
        private static string Fill(string template, DeliveryNames names)
        {
            var text = new StringBuilder(template.Length);
            int position = 0;
            while (position < template.Length)
            {
                int open = template.IndexOf(Open, position, StringComparison.Ordinal);
                if (open < 0)
                {
                    break;
                }

                string placeholder = PlaceholderAt(template, open + Open.Length);
                if (placeholder == null)
                {
                    // One character on, not two: in `{{{actor}}` the placeholder starts at the second brace.
                    text.Append(template, position, open + 1 - position);
                    position = open + 1;
                    continue;
                }

                text.Append(template, position, open - position).Append(ValueOf(placeholder, names));
                position = open + Open.Length + placeholder.Length + Close.Length;
            }

            return text.Append(template, position, template.Length - position).ToString();
        }

        private static string PlaceholderAt(string template, int start)
        {
            foreach (string name in DeliverySpecs.Placeholders)
            {
                if (string.CompareOrdinal(template, start, name + Close, 0, name.Length + Close.Length) == 0)
                {
                    return name;
                }
            }

            return null;
        }

        private static string ValueOf(string placeholder, DeliveryNames names)
        {
            switch (placeholder)
            {
                case "actor":
                    return names.Actor ?? string.Empty;
                case "record":
                    return names.Record ?? string.Empty;
                case "table":
                    return names.Table ?? string.Empty;
                case "field":
                    return names.Field ?? string.Empty;
                default:
                    throw new InvalidOperationException("a placeholder of the contract without a value");
            }
        }

        /// <summary>Every run of line breaks becomes one space.</summary>
        private static string OnOneLine(string text)
        {
            var line = new StringBuilder(text.Length);
            bool breaking = false;
            foreach (char unit in text)
            {
                bool isBreak = unit == '\r' || unit == '\n';
                if (!isBreak)
                {
                    line.Append(unit);
                }
                else if (!breaking)
                {
                    line.Append(' ');
                }

                breaking = isBreak;
            }

            return line.ToString();
        }

        /// <summary>At most `limit` UTF-16 units, the ellipsis included, and never half a surrogate pair.</summary>
        private static string Cut(string text, int? limit)
        {
            if (!limit.HasValue || text.Length <= limit.Value)
            {
                return text;
            }

            int kept = limit.Value - 1;
            if (kept > 0 && char.IsHighSurrogate(text[kept - 1]) && char.IsLowSurrogate(text[kept]))
            {
                kept--;
            }

            return text.Substring(0, kept) + Ellipsis;
        }

        private static int? LimitOf(string name)
        {
            foreach (KeyValuePair<string, int> cut in DeliverySpecs.Cuts)
            {
                if (string.Equals(cut.Key, name, StringComparison.Ordinal))
                {
                    return cut.Value;
                }
            }

            return null;
        }

        private static string Default(string path, bool german)
        {
            foreach (DefaultTextSpec text in DeliverySpecs.DefaultTexts)
            {
                if (string.Equals(text.Path, path, StringComparison.Ordinal))
                {
                    return german ? text.German : text.English;
                }
            }

            throw new InvalidOperationException("a text of the contract without a default");
        }

        /// <summary>
        /// The name in German or English. An environment can hold several forms of one
        /// language; the one with the lowest number counts, so that the choice is always the same.
        /// </summary>
        private static string InTextLanguage(IReadOnlyDictionary<int, string> labels, int? languageId)
        {
            int wanted = IsGerman(languageId) ? German : English;
            int best = int.MaxValue;
            string name = null;
            if (labels != null)
            {
                foreach (KeyValuePair<int, string> label in labels)
                {
                    if ((label.Key & PrimaryLanguageMask) != wanted || string.IsNullOrEmpty(label.Value))
                    {
                        continue;
                    }

                    if (label.Key == languageId)
                    {
                        return label.Value;
                    }

                    if (label.Key < best)
                    {
                        best = label.Key;
                        name = label.Value;
                    }
                }
            }

            return name;
        }
    }

    /// <summary>The links to a record and the HTML of an e-mail (contract §10.3).</summary>
    public static class DeliveryLinks
    {
        /// <summary>The link of a notification: relative, it opens the record in the app the person is in.</summary>
        public static string InApp(string appId, string table, string recordId)
        {
            return Link(
                string.IsNullOrEmpty(appId) ? DeliverySpecs.InAppLink : DeliverySpecs.InAppLinkWithApp,
                null,
                appId,
                table,
                recordId);
        }

        /// <summary>The link of an e-mail and of Teams.</summary>
        public static string Absolute(string webApplication, string appId, string table, string recordId)
        {
            if (string.IsNullOrEmpty(webApplication))
            {
                // A link to nowhere would look like one that works.
                throw new InvalidOperationException("the environment names no address");
            }

            return Link(
                string.IsNullOrEmpty(appId) ? DeliverySpecs.AbsoluteLink : DeliverySpecs.AbsoluteLinkWithApp,
                webApplication.TrimEnd('/'),
                appId,
                table,
                recordId);
        }

        /// <summary>The HTML of an e-mail. Text and names arrive as text, and its one link is this one.</summary>
        public static string Html(string body, string linkText, string link)
        {
            return Fill(DeliverySpecs.EmailHtml, name =>
            {
                switch (name)
                {
                    case "body":
                        return TextInHtml(body);
                    case "linkText":
                        return TextInHtml(linkText);
                    case "link":
                        return Escape(link);
                    default:
                        return null;
                }
            });
        }

        private static string Link(string pattern, string webApplication, string appId, string table, string recordId)
        {
            return Fill(pattern, name =>
            {
                switch (name)
                {
                    case "webApplication":
                        return webApplication;
                    case "appId":
                        // The one part somebody typed. An id stays as it is.
                        return Uri.EscapeDataString(appId);
                    case "table":
                        return table;
                    case "recordId":
                        return recordId;
                    default:
                        return null;
                }
            });
        }

        /// <summary>
        /// Fills a pattern of the contract, `{name}` by `{name}`, in one pass: what was put in
        /// is not read again, whatever braces it holds.
        /// </summary>
        private static string Fill(string pattern, Func<string, string> valueOf)
        {
            var text = new StringBuilder();
            int position = 0;
            while (position < pattern.Length)
            {
                int open = pattern.IndexOf('{', position);
                int close = open < 0 ? -1 : pattern.IndexOf('}', open);
                if (close < 0)
                {
                    break;
                }

                string value = valueOf(pattern.Substring(open + 1, close - open - 1));
                if (value == null)
                {
                    throw new InvalidOperationException("a pattern of the contract with a part that has no value");
                }

                text.Append(pattern, position, open - position).Append(value);
                position = close + 1;
            }

            return text.Append(pattern, position, pattern.Length - position).ToString();
        }

        private static string TextInHtml(string text)
        {
            return Escape(text).Replace("\r\n", "<br>").Replace("\r", "<br>").Replace("\n", "<br>");
        }

        private static string Escape(string text)
        {
            return text
                .Replace("&", "&amp;")
                .Replace("<", "&lt;")
                .Replace(">", "&gt;")
                .Replace("\"", "&quot;")
                .Replace("'", "&#39;");
        }
    }
}
