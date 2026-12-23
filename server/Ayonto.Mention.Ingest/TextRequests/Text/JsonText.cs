using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text;

namespace Ayonto.Mention.Ingest.TextRequests
{
    /// <summary>
    /// Writes JSON the one way the plug-in writes it: no whitespace between the tokens,
    /// and only the escapes JSON demands (quote, backslash and the control characters
    /// below U+0020). The settings row and the result of `settings.read` are written by
    /// this same code, which is what keeps the result inside its column (contract §6.8.1).
    /// </summary>
    public sealed class JsonText
    {
        private readonly StringBuilder _text = new StringBuilder();

        // How many values each open object or list holds so far.
        private readonly Stack<int> _counts = new Stack<int>();

        // A name was written and its value has not followed yet.
        private bool _afterName;

        public JsonText BeginObject()
        {
            BeforeValue();
            _text.Append('{');
            _counts.Push(0);
            return this;
        }

        public JsonText EndObject()
        {
            _counts.Pop();
            _text.Append('}');
            return this;
        }

        public JsonText BeginArray()
        {
            BeforeValue();
            _text.Append('[');
            _counts.Push(0);
            return this;
        }

        public JsonText EndArray()
        {
            _counts.Pop();
            _text.Append(']');
            return this;
        }

        /// <summary>The name of the next member of the open object.</summary>
        public JsonText Name(string name)
        {
            BeforeValue();
            AppendString(name);
            _text.Append(':');
            _afterName = true;
            return this;
        }

        public JsonText Value(string value)
        {
            BeforeValue();
            if (value == null)
            {
                _text.Append("null");
            }
            else
            {
                AppendString(value);
            }

            return this;
        }

        public JsonText Value(int value)
        {
            BeforeValue();
            _text.Append(value.ToString(CultureInfo.InvariantCulture));
            return this;
        }

        public JsonText Value(bool value)
        {
            BeforeValue();
            _text.Append(value ? "true" : "false");
            return this;
        }

        public JsonText Null()
        {
            BeforeValue();
            _text.Append("null");
            return this;
        }

        /// <summary>A time as the contract writes it: UTC, ISO 8601, whole seconds.</summary>
        public JsonText Value(DateTime? value)
        {
            return value.HasValue ? Value(Time(value.Value)) : Null();
        }

        /// <summary>Text that already is JSON written this way, taken over unchanged.</summary>
        public JsonText Raw(string json)
        {
            BeforeValue();
            _text.Append(json);
            return this;
        }

        public JsonText Member(string name, string value)
        {
            return Name(name).Value(value);
        }

        public JsonText Member(string name, int value)
        {
            return Name(name).Value(value);
        }

        public JsonText Member(string name, bool value)
        {
            return Name(name).Value(value);
        }

        public JsonText Member(string name, DateTime? value)
        {
            return Name(name).Value(value);
        }

        public override string ToString()
        {
            return _text.ToString();
        }

        /// <summary>UTC after ISO 8601 without fractions, e.g. `2026-12-22T19:30:00Z`.</summary>
        public static string Time(DateTime value)
        {
            return value.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture);
        }

        /// <summary>Reads a time written by <see cref="Time"/>; anything else is no time.</summary>
        public static bool TryReadTime(string text, out DateTime value)
        {
            return DateTime.TryParseExact(
                text,
                "yyyy-MM-dd'T'HH:mm:ss'Z'",
                CultureInfo.InvariantCulture,
                DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal,
                out value);
        }

        private void BeforeValue()
        {
            if (_afterName)
            {
                _afterName = false;
                return;
            }

            if (_counts.Count == 0)
            {
                return;
            }

            int count = _counts.Pop();
            if (count > 0)
            {
                _text.Append(',');
            }

            _counts.Push(count + 1);
        }

        private void AppendString(string value)
        {
            _text.Append('"');
            foreach (char unit in value)
            {
                switch (unit)
                {
                    case '"':
                        _text.Append("\\\"");
                        break;
                    case '\\':
                        _text.Append("\\\\");
                        break;
                    case '\n':
                        _text.Append("\\n");
                        break;
                    case '\r':
                        _text.Append("\\r");
                        break;
                    case '\t':
                        _text.Append("\\t");
                        break;
                    case '\b':
                        _text.Append("\\b");
                        break;
                    case '\f':
                        _text.Append("\\f");
                        break;
                    default:
                        if (unit < ' ')
                        {
                            _text.Append("\\u").Append(((int)unit).ToString("x4", CultureInfo.InvariantCulture));
                        }
                        else
                        {
                            _text.Append(unit);
                        }

                        break;
                }
            }

            _text.Append('"');
        }
    }
}
