using System;
using System.Collections.Generic;
using Ayonto.Mention.Ingest.Json;

namespace Ayonto.Mention.Ingest.TextRequests
{
    /// <summary>One text template of a column.</summary>
    internal sealed class TextTemplate
    {
        public const int NameMaxLength = 100;

        public string Id { get; set; }

        public string Name { get; set; }

        public string Markdown { get; set; }
    }

    /// <summary>
    /// The settings of one host column (contract §9.2): always complete. What a request
    /// left out stands here with its default, and that is also what is stored.
    ///
    /// Names, types, defaults and ranges are not written down here a second time; they
    /// come from <see cref="SettingSpecs"/>, which a test holds against the contract.
    /// </summary>
    internal sealed class ColumnSettings
    {
        public const string EnabledPath = "enabled";
        public const string MarkdownEnabledPath = "markdown.enabled";
        public const string MentionsEnabledPath = "mentions.enabled";
        public const string EmailEnabledPath = "mentions.email.enabled";
        public const string MaxPerInitiatorPerHourPath = "mentions.maxPerInitiatorPerHour";
        public const string CooldownMinutesPath = "mentions.cooldownMinutes";
        public const string MaxRecipientsPerFieldPath = "mentions.maxRecipientsPerField";
        public const string SenderQueueIdPath = "mentions.email.senderQueueId";
        public const string AllowedHostsPath = "images.allowedHosts";
        public const string TemplatesPath = "templates";

        private readonly Dictionary<string, object> _values = new Dictionary<string, object>(StringComparer.Ordinal);

        private ColumnSettings()
        {
            foreach (SettingSpec setting in SettingSpecs.All)
            {
                _values[setting.Path] = setting.Default;
            }

            _values[AllowedHostsPath] = new List<string>();
            _values[TemplatesPath] = new List<TextTemplate>();
        }

        public bool Enabled
        {
            get { return Flag(EnabledPath); }
        }

        /// <summary>
        /// E-mails would go out and have no sender: refused when saved, readable when a row of
        /// 2.0 holds it. With one of the three switches off none goes out, so what is there can
        /// always be switched off.
        /// </summary>
        public bool EmailLacksSender
        {
            get
            {
                return Enabled
                    && Flag(MentionsEnabledPath)
                    && Flag(EmailEnabledPath)
                    && Text(SenderQueueIdPath).Length == 0;
            }
        }

        public IReadOnlyList<string> AllowedHosts
        {
            get { return (List<string>)_values[AllowedHostsPath]; }
        }

        public IReadOnlyList<TextTemplate> Templates
        {
            get { return (List<TextTemplate>)_values[TemplatesPath]; }
        }

        /// <summary>The switch of a channel or of the share, by its name in the contract (<see cref="DeliverySpecs.Order"/>).</summary>
        public static string ChannelEnabledPath(string channel)
        {
            return "mentions." + channel + ".enabled";
        }

        public static ColumnSettings Defaults()
        {
            return new ColumnSettings();
        }

        public bool Flag(string path)
        {
            return (bool)_values[path];
        }

        public int Number(string path)
        {
            return (int)_values[path];
        }

        public string Text(string path)
        {
            return (string)_values[path];
        }

        /// <summary>
        /// Reads settings a request sent. Everything missing keeps its default. An unknown
        /// field, a wrong type or a value outside its range makes the whole thing invalid.
        /// </summary>
        public static bool TryRead(JsonValue json, out ColumnSettings settings)
        {
            settings = new ColumnSettings();
            return json != null && json.Kind == JsonKind.Object && settings.ReadGroup(json, string.Empty);
        }

        /// <summary>Reads what a settings row holds. A row nobody can read counts as defaults.</summary>
        public static ColumnSettings FromStored(string data)
        {
            JsonValue json;
            string problem;
            ColumnSettings settings;
            if (!string.IsNullOrEmpty(data)
                && JsonReader.TryRead(data, out json, out problem)
                && TryRead(json, out settings))
            {
                return settings;
            }

            return new ColumnSettings();
        }

        /// <summary>
        /// What the request says about `enabled` before anything else is looked at: true,
        /// false (also when missing), or null when the value is no yes/no.
        /// </summary>
        public static bool? EnabledIn(JsonValue json)
        {
            JsonValue value = json == null ? null : json.Member(EnabledPath);
            if (value == null)
            {
                return false;
            }

            bool enabled;
            return value.TryReadBoolean(out enabled) ? (bool?)enabled : null;
        }

        /// <summary>The complete settings as the one JSON object that is stored.</summary>
        public string ToStoredText()
        {
            var text = new JsonText().BeginObject();
            WriteMembers(text, true);
            return text.EndObject().ToString();
        }

        /// <summary>The members of the settings in the order of the contract, into an open object.</summary>
        public void WriteMembers(JsonText text, bool withTemplates)
        {
            var open = new List<string>();
            foreach (SettingSpec setting in SettingSpecs.All)
            {
                if (!withTemplates && string.Equals(setting.Path, TemplatesPath, StringComparison.Ordinal))
                {
                    continue;
                }

                string[] parts = setting.Path.Split('.');
                int groups = parts.Length - 1;
                int same = 0;
                while (same < open.Count && same < groups && string.Equals(open[same], parts[same], StringComparison.Ordinal))
                {
                    same++;
                }

                while (open.Count > same)
                {
                    text.EndObject();
                    open.RemoveAt(open.Count - 1);
                }

                while (open.Count < groups)
                {
                    string group = parts[open.Count];
                    text.Name(group).BeginObject();
                    open.Add(group);
                }

                text.Name(parts[groups]);
                WriteValue(text, setting);
            }

            while (open.Count > 0)
            {
                text.EndObject();
                open.RemoveAt(open.Count - 1);
            }
        }

        public void WriteHosts(JsonText text)
        {
            text.BeginArray();
            foreach (string host in AllowedHosts)
            {
                text.Value(host);
            }

            text.EndArray();
        }

        public void WriteTemplates(JsonText text)
        {
            text.BeginArray();
            foreach (TextTemplate template in Templates)
            {
                text.BeginObject()
                    .Member("id", template.Id)
                    .Member("name", template.Name)
                    .Member("markdown", template.Markdown)
                    .EndObject();
            }

            text.EndArray();
        }

        private void WriteValue(JsonText text, SettingSpec setting)
        {
            if (string.Equals(setting.Path, AllowedHostsPath, StringComparison.Ordinal))
            {
                WriteHosts(text);
            }
            else if (string.Equals(setting.Path, TemplatesPath, StringComparison.Ordinal))
            {
                WriteTemplates(text);
            }
            else if (string.Equals(setting.Type, SettingSpec.Boolean, StringComparison.Ordinal))
            {
                text.Value(Flag(setting.Path));
            }
            else if (string.Equals(setting.Type, SettingSpec.Integer, StringComparison.Ordinal))
            {
                text.Value(Number(setting.Path));
            }
            else
            {
                text.Value(Text(setting.Path));
            }
        }

        private bool ReadGroup(JsonValue group, string prefix)
        {
            foreach (KeyValuePair<string, JsonValue> member in group.Members)
            {
                // The dot is how the contract writes nesting (§9.2). As part of a name it
                // would reach a nested setting from the wrong level.
                if (member.Key.IndexOf('.') >= 0)
                {
                    return false;
                }

                string path = prefix + member.Key;
                SettingSpec setting = Find(path);
                if (setting != null)
                {
                    if (!ReadValue(setting, member.Value))
                    {
                        return false;
                    }
                }
                else if (IsGroup(path))
                {
                    if (member.Value.Kind != JsonKind.Object || !ReadGroup(member.Value, path + "."))
                    {
                        return false;
                    }
                }
                else
                {
                    return false;
                }
            }

            return true;
        }

        private bool ReadValue(SettingSpec setting, JsonValue value)
        {
            if (string.Equals(setting.Path, AllowedHostsPath, StringComparison.Ordinal))
            {
                return ReadHosts(setting, value);
            }

            if (string.Equals(setting.Path, TemplatesPath, StringComparison.Ordinal))
            {
                return ReadTemplates(setting, value);
            }

            if (string.Equals(setting.Type, SettingSpec.Boolean, StringComparison.Ordinal))
            {
                bool flag;
                if (!value.TryReadBoolean(out flag))
                {
                    return false;
                }

                _values[setting.Path] = flag;
                return true;
            }

            if (string.Equals(setting.Type, SettingSpec.Integer, StringComparison.Ordinal))
            {
                int number;
                if (!value.TryReadInt32(out number)
                    || (setting.Min.HasValue && number < setting.Min.Value)
                    || (setting.Max.HasValue && number > setting.Max.Value))
                {
                    return false;
                }

                _values[setting.Path] = number;
                return true;
            }

            string text;
            if (!value.TryReadString(out text) || (setting.Max.HasValue && text.Length > setting.Max.Value))
            {
                return false;
            }

            // The queue the e-mail comes from: none, or an id in the one form every id has.
            if (string.Equals(setting.Path, SenderQueueIdPath, StringComparison.Ordinal)
                && text.Length > 0
                && !TextKeys.IsId(text))
            {
                return false;
            }

            _values[setting.Path] = text;
            return true;
        }

        private bool ReadHosts(SettingSpec setting, JsonValue value)
        {
            if (value.Kind != JsonKind.Array || value.Items.Count > setting.Max.GetValueOrDefault(int.MaxValue))
            {
                return false;
            }

            var hosts = new List<string>();
            foreach (JsonValue item in value.Items)
            {
                string host;
                if (!item.TryReadString(out host) || !IsHostName(host))
                {
                    return false;
                }

                hosts.Add(host);
            }

            _values[AllowedHostsPath] = hosts;
            return true;
        }

        private bool ReadTemplates(SettingSpec setting, JsonValue value)
        {
            if (value.Kind != JsonKind.Array || value.Items.Count > setting.Max.GetValueOrDefault(int.MaxValue))
            {
                return false;
            }

            var templates = new List<TextTemplate>();
            foreach (JsonValue item in value.Items)
            {
                string id;
                string name;
                string markdown;
                if (item.Kind != JsonKind.Object
                    || item.Members.Count != 3
                    || item.Member("id") == null
                    || item.Member("name") == null
                    || item.Member("markdown") == null
                    || !item.Member("id").TryReadString(out id)
                    || !item.Member("name").TryReadString(out name)
                    || !item.Member("markdown").TryReadString(out markdown)
                    || !TextKeys.IsId(id)
                    || name.Length < 1
                    || name.Length > TextTemplate.NameMaxLength
                    || !PlainText.WithinLimit(markdown))
                {
                    return false;
                }

                templates.Add(new TextTemplate { Id = id, Name = name, Markdown = markdown });
            }

            _values[TemplatesPath] = templates;
            return true;
        }

        /// <summary>A host name in lowercase without scheme, port and path: 1 to 253 of `a-z`, `0-9`, `-`, `.`.</summary>
        private static bool IsHostName(string host)
        {
            if (host.Length < 1 || host.Length > TextLimits.AllowedHostMaxLength)
            {
                return false;
            }

            foreach (char unit in host)
            {
                bool allowed = (unit >= 'a' && unit <= 'z') || (unit >= '0' && unit <= '9') || unit == '-' || unit == '.';
                if (!allowed)
                {
                    return false;
                }
            }

            return true;
        }

        private static SettingSpec Find(string path)
        {
            foreach (SettingSpec setting in SettingSpecs.All)
            {
                if (string.Equals(setting.Path, path, StringComparison.Ordinal))
                {
                    return setting;
                }
            }

            return null;
        }

        private static bool IsGroup(string path)
        {
            string prefix = path + ".";
            foreach (SettingSpec setting in SettingSpecs.All)
            {
                if (setting.Path.StartsWith(prefix, StringComparison.Ordinal))
                {
                    return true;
                }
            }

            return false;
        }
    }
}
