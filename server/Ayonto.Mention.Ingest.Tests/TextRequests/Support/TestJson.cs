using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text;

namespace Ayonto.Mention.Ingest.Tests.Text
{
    public enum TestJsonKind
    {
        Object,
        Array,
        String,
        Number,
        Boolean,
        Null,
    }

    /// <summary>
    /// JSON as the test data are written: the members of an object keep the order of
    /// the file, and a number keeps its digits. The scenarios need both, because a
    /// request writes `ayonto_data` "without white space and in the order of the file".
    ///
    /// Deliberately not the plug-in's own reader. A test that reads its expectations
    /// with the code it tests can only agree with it.
    /// </summary>
    public sealed class TestJson
    {
        private readonly List<KeyValuePair<string, TestJson>> _members = new List<KeyValuePair<string, TestJson>>();
        private readonly List<TestJson> _items = new List<TestJson>();

        private TestJson(TestJsonKind kind)
        {
            Kind = kind;
        }

        public TestJsonKind Kind { get; }

        public string Text { get; private set; }

        public bool Flag { get; private set; }

        public IReadOnlyList<KeyValuePair<string, TestJson>> Members
        {
            get { return _members; }
        }

        public IReadOnlyList<TestJson> Items
        {
            get { return _items; }
        }

        public bool IsNull
        {
            get { return Kind == TestJsonKind.Null; }
        }

        /// <summary>The member of that name, or null if this is no object or has none.</summary>
        public TestJson this[string name]
        {
            get
            {
                foreach (KeyValuePair<string, TestJson> member in _members)
                {
                    if (string.Equals(member.Key, name, StringComparison.Ordinal))
                    {
                        return member.Value;
                    }
                }

                return null;
            }
        }

        public bool Has(string name)
        {
            return this[name] != null;
        }

        public string AsString()
        {
            if (Kind != TestJsonKind.String)
            {
                throw new InvalidOperationException("not a string: " + ToCompact());
            }

            return Text;
        }

        public int AsInt()
        {
            if (Kind != TestJsonKind.Number)
            {
                throw new InvalidOperationException("not a number: " + ToCompact());
            }

            return int.Parse(Text, NumberStyles.AllowLeadingSign, CultureInfo.InvariantCulture);
        }

        public bool AsBool()
        {
            if (Kind != TestJsonKind.Boolean)
            {
                throw new InvalidOperationException("not a yes/no: " + ToCompact());
            }

            return Flag;
        }

        public List<string> Strings()
        {
            var all = new List<string>();
            foreach (TestJson item in _items)
            {
                all.Add(item.AsString());
            }

            return all;
        }

        /// <summary>Without white space, members in the order they were read.</summary>
        public string ToCompact()
        {
            var text = new StringBuilder();
            Write(text);
            return text.ToString();
        }

        /// <summary>The same content: members in any order, numbers by value.</summary>
        public static bool SameContent(TestJson left, TestJson right)
        {
            if (left == null || right == null)
            {
                return left == null && right == null;
            }

            if (left.Kind != right.Kind)
            {
                return false;
            }

            switch (left.Kind)
            {
                case TestJsonKind.Object:
                    if (left._members.Count != right._members.Count)
                    {
                        return false;
                    }

                    foreach (KeyValuePair<string, TestJson> member in left._members)
                    {
                        if (!SameContent(member.Value, right[member.Key]))
                        {
                            return false;
                        }
                    }

                    return true;

                case TestJsonKind.Array:
                    if (left._items.Count != right._items.Count)
                    {
                        return false;
                    }

                    for (int index = 0; index < left._items.Count; index++)
                    {
                        if (!SameContent(left._items[index], right._items[index]))
                        {
                            return false;
                        }
                    }

                    return true;

                case TestJsonKind.String:
                    return string.Equals(left.Text, right.Text, StringComparison.Ordinal);

                case TestJsonKind.Number:
                    return decimal.Parse(left.Text, NumberStyles.Float, CultureInfo.InvariantCulture)
                        == decimal.Parse(right.Text, NumberStyles.Float, CultureInfo.InvariantCulture);

                case TestJsonKind.Boolean:
                    return left.Flag == right.Flag;

                default:
                    return true;
            }
        }

        public static TestJson Parse(string text)
        {
            int at = 0;
            TestJson value = Read(text, ref at);
            SkipSpace(text, ref at);
            if (at != text.Length)
            {
                throw new FormatException("text after the JSON value at " + at.ToString(CultureInfo.InvariantCulture));
            }

            return value;
        }

        private void Write(StringBuilder text)
        {
            switch (Kind)
            {
                case TestJsonKind.Object:
                    text.Append('{');
                    for (int index = 0; index < _members.Count; index++)
                    {
                        text.Append(index == 0 ? string.Empty : ",");
                        WriteString(text, _members[index].Key);
                        text.Append(':');
                        _members[index].Value.Write(text);
                    }

                    text.Append('}');
                    break;

                case TestJsonKind.Array:
                    text.Append('[');
                    for (int index = 0; index < _items.Count; index++)
                    {
                        text.Append(index == 0 ? string.Empty : ",");
                        _items[index].Write(text);
                    }

                    text.Append(']');
                    break;

                case TestJsonKind.String:
                    WriteString(text, Text);
                    break;

                case TestJsonKind.Number:
                    text.Append(Text);
                    break;

                case TestJsonKind.Boolean:
                    text.Append(Flag ? "true" : "false");
                    break;

                default:
                    text.Append("null");
                    break;
            }
        }

        private static void WriteString(StringBuilder text, string value)
        {
            text.Append('"');
            foreach (char character in value)
            {
                switch (character)
                {
                    case '"':
                        text.Append("\\\"");
                        break;
                    case '\\':
                        text.Append("\\\\");
                        break;
                    case '\n':
                        text.Append("\\n");
                        break;
                    case '\r':
                        text.Append("\\r");
                        break;
                    case '\t':
                        text.Append("\\t");
                        break;
                    default:
                        if (character < ' ')
                        {
                            text.Append("\\u").Append(((int)character).ToString("x4", CultureInfo.InvariantCulture));
                        }
                        else
                        {
                            text.Append(character);
                        }

                        break;
                }
            }

            text.Append('"');
        }

        private static void SkipSpace(string text, ref int at)
        {
            while (at < text.Length && (text[at] == ' ' || text[at] == '\n' || text[at] == '\r' || text[at] == '\t'))
            {
                at++;
            }
        }

        private static TestJson Read(string text, ref int at)
        {
            SkipSpace(text, ref at);
            if (at >= text.Length)
            {
                throw new FormatException("the JSON text ends early");
            }

            char first = text[at];
            if (first == '{')
            {
                var value = new TestJson(TestJsonKind.Object);
                at++;
                SkipSpace(text, ref at);
                if (text[at] == '}')
                {
                    at++;
                    return value;
                }

                while (true)
                {
                    SkipSpace(text, ref at);
                    string name = ReadString(text, ref at);
                    SkipSpace(text, ref at);
                    Expect(text, ref at, ':');
                    value._members.Add(new KeyValuePair<string, TestJson>(name, Read(text, ref at)));
                    SkipSpace(text, ref at);
                    if (text[at] == ',')
                    {
                        at++;
                        continue;
                    }

                    Expect(text, ref at, '}');
                    return value;
                }
            }

            if (first == '[')
            {
                var value = new TestJson(TestJsonKind.Array);
                at++;
                SkipSpace(text, ref at);
                if (text[at] == ']')
                {
                    at++;
                    return value;
                }

                while (true)
                {
                    value._items.Add(Read(text, ref at));
                    SkipSpace(text, ref at);
                    if (text[at] == ',')
                    {
                        at++;
                        continue;
                    }

                    Expect(text, ref at, ']');
                    return value;
                }
            }

            if (first == '"')
            {
                return new TestJson(TestJsonKind.String) { Text = ReadString(text, ref at) };
            }

            if (Starts(text, at, "true"))
            {
                at += 4;
                return new TestJson(TestJsonKind.Boolean) { Flag = true };
            }

            if (Starts(text, at, "false"))
            {
                at += 5;
                return new TestJson(TestJsonKind.Boolean) { Flag = false };
            }

            if (Starts(text, at, "null"))
            {
                at += 4;
                return new TestJson(TestJsonKind.Null);
            }

            int start = at;
            while (at < text.Length && "+-0123456789.eE".IndexOf(text[at]) >= 0)
            {
                at++;
            }

            if (at == start)
            {
                throw new FormatException("no JSON value at " + at.ToString(CultureInfo.InvariantCulture));
            }

            return new TestJson(TestJsonKind.Number) { Text = text.Substring(start, at - start) };
        }

        private static bool Starts(string text, int at, string word)
        {
            return string.CompareOrdinal(text, at, word, 0, word.Length) == 0;
        }

        private static void Expect(string text, ref int at, char character)
        {
            if (at >= text.Length || text[at] != character)
            {
                throw new FormatException(
                    "expected '" + character + "' at " + at.ToString(CultureInfo.InvariantCulture));
            }

            at++;
        }

        private static string ReadString(string text, ref int at)
        {
            Expect(text, ref at, '"');
            var value = new StringBuilder();
            while (text[at] != '"')
            {
                char character = text[at++];
                if (character != '\\')
                {
                    value.Append(character);
                    continue;
                }

                char escaped = text[at++];
                switch (escaped)
                {
                    case 'n':
                        value.Append('\n');
                        break;
                    case 'r':
                        value.Append('\r');
                        break;
                    case 't':
                        value.Append('\t');
                        break;
                    case 'b':
                        value.Append('\b');
                        break;
                    case 'f':
                        value.Append('\f');
                        break;
                    case 'u':
                        value.Append((char)int.Parse(text.Substring(at, 4), NumberStyles.HexNumber, CultureInfo.InvariantCulture));
                        at += 4;
                        break;
                    default:
                        value.Append(escaped);
                        break;
                }
            }

            at++;
            return value.ToString();
        }
    }
}
