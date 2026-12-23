using System;
using System.Collections.Generic;

namespace Ayonto.Mention.Ingest.TextRequests
{
    /// <summary>
    /// Whether a text is one JSON object by the grammar alone (RFC 8259), without reading
    /// it into values.
    ///
    /// The guard needs this for exactly one distinction (contract §6.4): settings that are
    /// no JSON object are a violation of the protocol, settings that are one but do not
    /// conform are rejected with `SETTINGS_INVALID`. The reader the plug-in reads values
    /// with refuses more than the grammar does, an object nested deeper than it follows
    /// and a name used twice; this check tells those apart from what is no JSON at all.
    ///
    /// It keeps the open brackets in a list of its own and does not recurse, so that the
    /// depth of a text is no risk for the stack.
    /// </summary>
    public static class JsonObjectSyntax
    {
        private enum Expect
        {
            Value,
            ValueOrArrayEnd,
            NameOrObjectEnd,
            Name,
            Colon,
            CommaOrEnd,
        }

        public static bool Holds(string text)
        {
            if (text == null)
            {
                return false;
            }

            int at = SkipSpace(text, 0);
            if (at >= text.Length || text[at] != '{')
            {
                return false;
            }

            var open = new Stack<char>();
            Expect expect = Expect.Value;
            while (true)
            {
                at = SkipSpace(text, at);
                if (expect == Expect.CommaOrEnd && open.Count == 0)
                {
                    // The one value is complete: nothing but white space may follow.
                    return at == text.Length;
                }

                if (at >= text.Length)
                {
                    return false;
                }

                char character = text[at];
                switch (expect)
                {
                    case Expect.ValueOrArrayEnd:
                        if (character == ']')
                        {
                            open.Pop();
                            at++;
                            expect = Expect.CommaOrEnd;
                            break;
                        }

                        expect = Expect.Value;
                        break;

                    case Expect.NameOrObjectEnd:
                        if (character == '}')
                        {
                            open.Pop();
                            at++;
                            expect = Expect.CommaOrEnd;
                            break;
                        }

                        expect = Expect.Name;
                        break;

                    case Expect.Name:
                        if (character != '"' || !SkipString(text, ref at))
                        {
                            return false;
                        }

                        expect = Expect.Colon;
                        break;

                    case Expect.Colon:
                        if (character != ':')
                        {
                            return false;
                        }

                        at++;
                        expect = Expect.Value;
                        break;

                    case Expect.CommaOrEnd:
                        if (character == ',')
                        {
                            at++;
                            expect = open.Peek() == '{' ? Expect.Name : Expect.Value;
                        }
                        else if ((character == '}' && open.Peek() == '{') || (character == ']' && open.Peek() == '['))
                        {
                            open.Pop();
                            at++;
                        }
                        else
                        {
                            return false;
                        }

                        break;

                    default:
                        if (character == '{')
                        {
                            open.Push('{');
                            at++;
                            expect = Expect.NameOrObjectEnd;
                        }
                        else if (character == '[')
                        {
                            open.Push('[');
                            at++;
                            expect = Expect.ValueOrArrayEnd;
                        }
                        else if (character == '"')
                        {
                            if (!SkipString(text, ref at))
                            {
                                return false;
                            }

                            expect = Expect.CommaOrEnd;
                        }
                        else if (SkipNumber(text, ref at)
                            || SkipWord(text, ref at, "true")
                            || SkipWord(text, ref at, "false")
                            || SkipWord(text, ref at, "null"))
                        {
                            expect = Expect.CommaOrEnd;
                        }
                        else
                        {
                            return false;
                        }

                        break;
                }
            }
        }

        private static int SkipSpace(string text, int at)
        {
            while (at < text.Length
                && (text[at] == ' ' || text[at] == '\t' || text[at] == '\n' || text[at] == '\r'))
            {
                at++;
            }

            return at;
        }

        /// <summary>From the opening quotation mark to behind the closing one.</summary>
        private static bool SkipString(string text, ref int at)
        {
            int index = at + 1;
            while (index < text.Length)
            {
                char character = text[index++];
                if (character == '"')
                {
                    at = index;
                    return true;
                }

                if (character < ' ')
                {
                    return false;
                }

                if (character != '\\')
                {
                    continue;
                }

                if (index >= text.Length)
                {
                    return false;
                }

                char escaped = text[index++];
                if (escaped == 'u')
                {
                    if (index + 4 > text.Length
                        || !IsHex(text[index])
                        || !IsHex(text[index + 1])
                        || !IsHex(text[index + 2])
                        || !IsHex(text[index + 3]))
                    {
                        return false;
                    }

                    index += 4;
                }
                else if ("\"\\/bfnrt".IndexOf(escaped) < 0)
                {
                    return false;
                }
            }

            return false;
        }

        private static bool SkipNumber(string text, ref int at)
        {
            int index = at;
            if (index < text.Length && text[index] == '-')
            {
                index++;
            }

            if (index >= text.Length || !IsDigit(text[index]))
            {
                return false;
            }

            if (text[index] == '0')
            {
                index++;
            }
            else
            {
                index = SkipDigits(text, index);
            }

            if (index < text.Length && text[index] == '.')
            {
                int fraction = SkipDigits(text, index + 1);
                if (fraction == index + 1)
                {
                    return false;
                }

                index = fraction;
            }

            if (index < text.Length && (text[index] == 'e' || text[index] == 'E'))
            {
                int exponent = index + 1;
                if (exponent < text.Length && (text[exponent] == '+' || text[exponent] == '-'))
                {
                    exponent++;
                }

                int end = SkipDigits(text, exponent);
                if (end == exponent)
                {
                    return false;
                }

                index = end;
            }

            at = index;
            return true;
        }

        private static int SkipDigits(string text, int at)
        {
            while (at < text.Length && IsDigit(text[at]))
            {
                at++;
            }

            return at;
        }

        private static bool SkipWord(string text, ref int at, string word)
        {
            if (string.CompareOrdinal(text, at, word, 0, word.Length) != 0)
            {
                return false;
            }

            at += word.Length;
            return true;
        }

        private static bool IsDigit(char character)
        {
            return character >= '0' && character <= '9';
        }

        private static bool IsHex(char character)
        {
            return IsDigit(character)
                || (character >= 'a' && character <= 'f')
                || (character >= 'A' && character <= 'F');
        }
    }
}
