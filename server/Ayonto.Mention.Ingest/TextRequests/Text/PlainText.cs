using System;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;

namespace Ayonto.Mention.Ingest.TextRequests
{
    /// <summary>
    /// The two things the plug-in does with a text: count it and hash it (contract §11).
    ///
    /// It never turns Markdown into plain text; there is no parser on the server. And it
    /// never changes the Unicode form of a text: composed and decomposed characters are
    /// different texts here, because the platform this runs on and the browser could
    /// disagree about the composed form.
    /// </summary>
    public static class PlainText
    {
        private const char LineFeed = '\n';
        private const char CarriageReturn = '\r';
        private const char Replacement = '\uFFFD';

        /// <summary>
        /// The length the limit is held against: UTF-16 units after `CRLF` and a single
        /// `CR` became `LF`. A `CRLF` counts as one. A missing text has the length 0.
        /// </summary>
        public static int Length(string text)
        {
            if (string.IsNullOrEmpty(text))
            {
                return 0;
            }

            int length = text.Length;
            for (int index = 0; index + 1 < text.Length; index++)
            {
                if (text[index] == CarriageReturn && text[index + 1] == LineFeed)
                {
                    length--;
                }
            }

            return length;
        }

        /// <summary>Whether a Markdown or a plain text is short enough to be read at all.</summary>
        public static bool WithinLimit(string text)
        {
            return Length(text) <= TextLimits.MarkdownMaxLength;
        }

        /// <summary>
        /// SHA-256 over the text as the plain text core hashes it: line ends to `LF`, a
        /// lone surrogate to U+FFFD, UTF-8, 64 lowercase hex characters. A missing value
        /// is the empty text.
        /// </summary>
        public static string Hash(string text)
        {
            string prepared = Prepared(text);
            byte[] bytes = new UTF8Encoding(false, true).GetBytes(prepared);
            byte[] digest;
            using (SHA256 algorithm = SHA256.Create())
            {
                digest = algorithm.ComputeHash(bytes);
            }

            var hex = new StringBuilder(digest.Length * 2);
            foreach (byte value in digest)
            {
                hex.Append(value.ToString("x2", CultureInfo.InvariantCulture));
            }

            return hex.ToString();
        }

        /// <summary>Whether a stored hash belongs to a text.</summary>
        public static bool HashFits(string storedHash, string text)
        {
            return string.Equals(storedHash, Hash(text), StringComparison.Ordinal);
        }

        /// <summary>Line ends to `LF`, lone surrogates to U+FFFD. Nothing else is touched.</summary>
        private static string Prepared(string text)
        {
            if (string.IsNullOrEmpty(text))
            {
                return string.Empty;
            }

            var prepared = new StringBuilder(text.Length);
            for (int index = 0; index < text.Length; index++)
            {
                char unit = text[index];
                if (unit == CarriageReturn)
                {
                    if (index + 1 < text.Length && text[index + 1] == LineFeed)
                    {
                        index++;
                    }

                    prepared.Append(LineFeed);
                }
                else if (char.IsHighSurrogate(unit))
                {
                    if (index + 1 < text.Length && char.IsLowSurrogate(text[index + 1]))
                    {
                        prepared.Append(unit).Append(text[index + 1]);
                        index++;
                    }
                    else
                    {
                        prepared.Append(Replacement);
                    }
                }
                else if (char.IsLowSurrogate(unit))
                {
                    prepared.Append(Replacement);
                }
                else
                {
                    prepared.Append(unit);
                }
            }

            return prepared.ToString();
        }
    }
}
