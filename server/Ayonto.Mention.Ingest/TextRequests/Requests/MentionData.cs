using System;
using System.Collections.Generic;
using Ayonto.Mention.Ingest.Json;

namespace Ayonto.Mention.Ingest.TextRequests
{
    /// <summary>
    /// `ayonto_data` of a mention: `{"texts": {…}, "delivery": {…}}` (contract §10.2). Each
    /// part names only the channels that were worked on, each channel only the fields that
    /// have a value.
    ///
    /// It holds the channels and fields of the contract and nothing else. The plug-in is
    /// the only writer of a mention, so there is nothing else to keep. A text that cannot
    /// be read counts as the empty one, and so does one that has not both parts.
    /// </summary>
    internal sealed class MentionData
    {
        public const string On = "on";
        public const string Code = "code";
        public const string NotificationId = "notificationId";

        private readonly Dictionary<string, string> _texts = new Dictionary<string, string>(StringComparer.Ordinal);
        private readonly Dictionary<string, string> _delivery = new Dictionary<string, string>(StringComparer.Ordinal);

        public static MentionData Read(string data)
        {
            var read = new MentionData();
            JsonValue json;
            string problem;
            if (string.IsNullOrEmpty(data) || !JsonReader.TryRead(data, out json, out problem))
            {
                return read;
            }

            JsonValue texts = json.Member(DeliverySpecs.TextsPart);
            JsonValue delivery = json.Member(DeliverySpecs.DeliveryPart);
            if (IsObject(texts) && IsObject(delivery))
            {
                Take(texts, DeliverySpecs.TextFields, read._texts);
                Take(delivery, DeliverySpecs.DeliveryFields, read._delivery);
            }

            return read;
        }

        /// <summary>A text that went out, or null.</summary>
        public string Text(string channel, string field)
        {
            return Get(_texts, channel, field);
        }

        /// <summary>Keeps a text that went out. Null takes it back.</summary>
        public void SetText(string channel, string field, string value)
        {
            Set(_texts, DeliverySpecs.TextFields, channel, field, value);
        }

        /// <summary>What is kept of the delivery of a channel, or null.</summary>
        public string Delivery(string channel, string field)
        {
            return Get(_delivery, channel, field);
        }

        /// <summary>Keeps a value of the delivery of a channel. Null takes it back.</summary>
        public void SetDelivery(string channel, string field, string value)
        {
            Set(_delivery, DeliverySpecs.DeliveryFields, channel, field, value);
        }

        /// <summary>A channel ended at this moment, with this code or, if it is null, without one.</summary>
        public void End(string channel, DateTime on, string code)
        {
            SetDelivery(channel, On, JsonText.Time(on));
            SetDelivery(channel, Code, code);
        }

        public string Write()
        {
            var text = new JsonText().BeginObject();
            Write(text, DeliverySpecs.TextsPart, DeliverySpecs.TextFields, _texts);
            Write(text, DeliverySpecs.DeliveryPart, DeliverySpecs.DeliveryFields, _delivery);
            return text.EndObject().ToString();
        }

        private static bool IsObject(JsonValue part)
        {
            return part != null && part.Kind == JsonKind.Object;
        }

        private static void Take(
            JsonValue part,
            IReadOnlyList<KeyValuePair<string, IReadOnlyList<string>>> known,
            Dictionary<string, string> into)
        {
            foreach (KeyValuePair<string, IReadOnlyList<string>> channel in known)
            {
                JsonValue held = part.Member(channel.Key);
                foreach (string field in channel.Value)
                {
                    JsonValue value = held == null ? null : held.Member(field);
                    string text;
                    if (value != null && value.TryReadString(out text))
                    {
                        into[Name(channel.Key, field)] = text;
                    }
                }
            }
        }

        private static void Write(
            JsonText text,
            string part,
            IReadOnlyList<KeyValuePair<string, IReadOnlyList<string>>> known,
            Dictionary<string, string> values)
        {
            text.Name(part).BeginObject();
            foreach (KeyValuePair<string, IReadOnlyList<string>> channel in known)
            {
                bool open = false;
                foreach (string field in channel.Value)
                {
                    string value;
                    if (!values.TryGetValue(Name(channel.Key, field), out value))
                    {
                        continue;
                    }

                    if (!open)
                    {
                        text.Name(channel.Key).BeginObject();
                        open = true;
                    }

                    text.Member(field, value);
                }

                if (open)
                {
                    text.EndObject();
                }
            }

            text.EndObject();
        }

        private static string Get(Dictionary<string, string> values, string channel, string field)
        {
            string value;
            return values.TryGetValue(Name(channel, field), out value) ? value : null;
        }

        private static void Set(
            Dictionary<string, string> values,
            IReadOnlyList<KeyValuePair<string, IReadOnlyList<string>>> known,
            string channel,
            string field,
            string value)
        {
            if (value == null)
            {
                values.Remove(Name(channel, field));
                return;
            }

            foreach (KeyValuePair<string, IReadOnlyList<string>> candidate in known)
            {
                if (!string.Equals(candidate.Key, channel, StringComparison.Ordinal))
                {
                    continue;
                }

                foreach (string name in candidate.Value)
                {
                    if (string.Equals(name, field, StringComparison.Ordinal))
                    {
                        values[Name(channel, field)] = value;
                        return;
                    }
                }
            }

            throw new ArgumentException("not a field the contract keeps for this channel", nameof(field));
        }

        private static string Name(string channel, string field)
        {
            return channel + "." + field;
        }
    }
}
