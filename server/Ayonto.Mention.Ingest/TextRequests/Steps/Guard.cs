using System;
using System.Collections.Generic;
using Ayonto.Mention.Ingest.Json;

namespace Ayonto.Mention.Ingest.TextRequests
{
    /// <summary>
    /// The guard (Create, stage 10) and the three protection steps (contract §6.4).
    ///
    /// The roles of the solution let their holders create rows, because a request is a
    /// row. That a holder can create nothing but a request, and can neither change nor
    /// restore anything, is the work of these steps alone.
    /// </summary>
    internal static class Guard
    {
        /// <summary>The checks of the guard, in the order of the contract. The first violation decides the code.</summary>
        public static void Check(StepCall call, TextServices services, DateTime now)
        {
            if (call.IsOwnWrite(services.SystemUserId))
            {
                return;
            }

            if (!services.Metadata.KeyIndexActive(now))
            {
                throw new TextProtocolException(TextErrors.KeyIndexInactive);
            }

            if (call.UserId != call.InitiatingUserId)
            {
                throw new TextProtocolException(TextErrors.ProtocolCaller);
            }

            RowValues target = call.Target ?? new RowValues();
            if (target.Number(TextColumns.SchemaVersion) != TextRules.SchemaVersion)
            {
                throw new TextProtocolException(TextErrors.ProtocolVersion);
            }

            RequestKindSpec kind = Contract.RequestKind(target.Number(TextColumns.RequestKind));
            if (target.Number(TextColumns.Kind) != RowKinds.Request || kind == null)
            {
                throw new TextProtocolException(TextErrors.ProtocolKind);
            }

            string column = FirstColumnOffList(target, kind) ?? FirstMalformedColumn(target, kind);
            if (column != null)
            {
                // The message names the column, and nothing else of what was sent. A name
                // that is no logical name cannot be a column; it is not repeated.
                throw new TextProtocolException(TextErrors.ProtocolFields, TextKeys.IsName(column) ? column : null);
            }

            if (target.Has(TextColumns.Owner) && !IsUser(target[TextColumns.Owner], call.UserId))
            {
                throw new TextProtocolException(TextErrors.ProtocolOwner);
            }

            if (RequestLimitReached(services, call.UserId, now))
            {
                throw new TextProtocolException(TextErrors.LimitRequests);
            }
        }

        /// <summary>Update, stage 10: nobody but the plug-in changes a row.</summary>
        public static void CheckWrite(StepCall call, TextServices services)
        {
            if (!call.IsOwnWrite(services.SystemUserId))
            {
                throw new TextProtocolException(TextErrors.ProtocolWrite);
            }
        }

        /// <summary>
        /// Delete, stage 10. Allowed are the plug-in's own deletes, the caller's own request
        /// row and dead rows. The row is read by a query as SYSTEM.
        /// </summary>
        public static void CheckDelete(StepCall call, TextServices services, DateTime now)
        {
            if (call.IsOwnWrite(services.SystemUserId))
            {
                return;
            }

            var query = new RowQuery
            {
                Most = 1,
                Columns = new[] { TextColumns.Kind, TextColumns.ExpiresOn },
            };
            if (call.TargetId.HasValue && call.TargetId.Value != Guid.Empty)
            {
                query.Id = call.TargetId;
            }
            else if (!string.IsNullOrEmpty(call.TargetKey))
            {
                query.Key = call.TargetKey;
            }
            else
            {
                throw new TextProtocolException(TextErrors.ProtocolDelete);
            }

            IReadOnlyList<TextRow> rows = services.Rows.Query(query);
            if (rows.Count == 1)
            {
                TextRow row = rows[0];
                bool ownRequest = row.Values.Number(TextColumns.Kind) == RowKinds.Request
                    && row.CreatedBy == call.UserId
                    && call.UserId == call.InitiatingUserId;
                if (ownRequest || row.IsExpired(now))
                {
                    return;
                }
            }

            throw new TextProtocolException(TextErrors.ProtocolDelete);
        }

        /// <summary>Restore, stage 10: never, for nobody.</summary>
        public static void CheckRestore()
        {
            throw new TextProtocolException(TextErrors.ProtocolRestore);
        }

        /// <summary>
        /// `LIMIT_REQUESTS`: the caller owns as many request rows that are not expired as
        /// the search asks for at most. Rows without an expiry do not count.
        /// </summary>
        public static bool RequestLimitReached(TextServices services, Guid callerId, DateTime now)
        {
            IReadOnlyList<TextRow> open = services.Rows.Query(new RowQuery
            {
                OwnerId = callerId,
                Kind = RowKinds.Request,
                ExpiresAfter = now,
                Most = SearchSpecs.OpenRequestsOfCaller.Most,
                Columns = new[] { TextColumns.Key },
            });
            return open.Count >= SearchSpecs.OpenRequestsOfCaller.Most;
        }

        /// <summary>
        /// The positive list: the six columns every request sets, the input columns of its
        /// kind and the owner. An attribute with the value null counts as not set, and so
        /// does a default the contract tolerates.
        /// </summary>
        private static string FirstColumnOffList(RowValues target, RequestKindSpec kind)
        {
            var allowed = new HashSet<string>(TextRules.RequestClientColumns, StringComparer.Ordinal);
            allowed.Add(TextColumns.Owner);
            foreach (InputSpec input in kind.Inputs)
            {
                allowed.Add(input.Column);
            }

            var names = new List<string>(target.Names);
            names.Sort(StringComparer.Ordinal);
            foreach (string name in names)
            {
                if (target.Has(name) && !allowed.Contains(name) && !IsToleratedDefault(name, target[name]))
                {
                    return name;
                }
            }

            return null;
        }

        /// <summary>
        /// Whether this is what the platform enters by itself in a column nobody sent. When
        /// it does so, before this stage or after it, is documented nowhere; the guard lets
        /// exactly that value pass, and any other one in the column is a violation.
        /// </summary>
        private static bool IsToleratedDefault(string column, object value)
        {
            foreach (KeyValuePair<string, bool> tolerated in TextRules.RequestToleratedDefaults)
            {
                if (string.Equals(column, tolerated.Key, StringComparison.Ordinal)
                    && value is bool
                    && (bool)value == tolerated.Value)
                {
                    return true;
                }
            }

            return false;
        }

        /// <summary>
        /// Required columns, forms, lengths and ranges: first the columns that name the
        /// request, then the input columns of the kind in the order of the contract.
        /// </summary>
        private static string FirstMalformedColumn(RowValues target, RequestKindSpec kind)
        {
            object id = target[TextColumns.TextId];
            if (!(id is Guid) || (Guid)id == Guid.Empty)
            {
                return TextColumns.TextId;
            }

            string key = TextKeys.Request(TextKeys.IdText((Guid)id));
            if (!string.Equals(target.Text(TextColumns.Key), key, StringComparison.Ordinal))
            {
                return TextColumns.Key;
            }

            if (!string.Equals(target.Text(TextColumns.Name), key, StringComparison.Ordinal))
            {
                return TextColumns.Name;
            }

            return FirstMalformedInput(target, kind);
        }

        /// <summary>
        /// The input columns of the kind alone. The processing step asks this again: what it
        /// builds keys from has passed these checks even where the guard did not run.
        /// </summary>
        public static string FirstMalformedInput(RowValues target, RequestKindSpec kind)
        {
            int oneOfSet = 0;
            string firstOneOf = null;
            foreach (InputSpec input in kind.Inputs)
            {
                bool set = target.Has(input.Column);
                if (set && !HasForm(input.Column, target[input.Column]))
                {
                    return input.Column;
                }

                if (string.Equals(input.Need, InputSpec.Required, StringComparison.Ordinal) && !set)
                {
                    return input.Column;
                }

                if (string.Equals(input.Need, InputSpec.OneOf, StringComparison.Ordinal))
                {
                    firstOneOf = firstOneOf ?? input.Column;
                    oneOfSet += set ? 1 : 0;
                }
            }

            if (firstOneOf != null && oneOfSet != 1)
            {
                return firstOneOf;
            }

            if (target.Has(TextColumns.Data) && !DataHasForm(target.Text(TextColumns.Data), kind))
            {
                return TextColumns.Data;
            }

            return null;
        }

        /// <summary>Type, length and range of the column (contract §3) and the form of what it holds.</summary>
        private static bool HasForm(string columnName, object value)
        {
            ColumnSpec column = Contract.Column(columnName);
            if (column == null)
            {
                return false;
            }

            switch (column.Type)
            {
                case ColumnType.Text:
                case ColumnType.Memo:
                    string text = value as string;
                    if (text == null || (column.MaxLength.HasValue && text.Length > column.MaxLength.Value))
                    {
                        return false;
                    }

                    return TextHasForm(columnName, text);

                case ColumnType.Integer:
                    if (!(value is int))
                    {
                        return false;
                    }

                    int number = (int)value;
                    return (!column.MinValue.HasValue || number >= column.MinValue.Value)
                        && (!column.MaxValue.HasValue || number <= column.MaxValue.Value);

                case ColumnType.Choice:
                    return value is int;

                case ColumnType.Boolean:
                    return value is bool;

                case ColumnType.DateTime:
                    return value is DateTime;

                default:
                    return false;
            }
        }

        private static bool TextHasForm(string columnName, string text)
        {
            switch (columnName)
            {
                case TextColumns.RecordTable:
                case TextColumns.SourceField:
                    return TextKeys.IsName(text);

                case TextColumns.RecordId:
                case TextColumns.DraftId:
                case TextColumns.RecipientUserId:
                case TextColumns.ActorUserId:
                case TextColumns.EventId:
                    return TextKeys.IsId(text);

                case TextColumns.PlainHash:
                case TextColumns.ContentHash:
                    return TextKeys.IsHash(text);

                default:
                    return true;
            }
        }

        /// <summary>
        /// What can be said about `ayonto_data` from the row alone: it is one JSON object,
        /// and for `draft.save` it holds the directory and nothing else. What the content
        /// means is the processing step's business.
        /// </summary>
        private static bool DataHasForm(string data, RequestKindSpec kind)
        {
            JsonValue value;
            string problem;
            if (!JsonReader.TryRead(data, out value, out problem))
            {
                // For settings the guard only says whether the value is a JSON object at
                // all (§6.4). An object the reader refuses, for its depth or for a name
                // used twice, is one that does not conform to §9.2: the processing step
                // rejects it with `SETTINGS_INVALID`.
                return kind.Value == RequestKinds.SettingsSave && JsonObjectSyntax.Holds(data);
            }

            if (value.Kind != JsonKind.Object)
            {
                return false;
            }

            if (kind.Value != RequestKinds.DraftSave)
            {
                return true;
            }

            return data.Length <= TextLimits.DraftDataMaxLength && Directory.HasForm(value);
        }

        private static bool IsUser(object owner, Guid userId)
        {
            var reference = owner as RowRef;
            return reference != null
                && string.Equals(reference.Table, Directory.UserTable, StringComparison.Ordinal)
                && reference.Id == userId;
        }
    }

    /// <summary>
    /// The directory of a draft or a field state: who the names in the Markdown are
    /// (contract §5.3). `{"directory":[{"name":"…","userId":"…"}]}`.
    /// </summary>
    internal static class Directory
    {
        public const string UserTable = "systemuser";
        public const string Member = "directory";
        public const string NameMember = "name";
        public const string UserIdMember = "userId";
        public const int NameMaxLength = 200;

        /// <summary>What is stored when a draft comes without `ayonto_data`.</summary>
        public const string Empty = "{\"directory\":[]}";

        /// <summary>Exactly the member `directory`: a list of at most 200 entries, each with exactly a name and a user id.</summary>
        public static bool HasForm(JsonValue data)
        {
            if (data.Members.Count != 1)
            {
                return false;
            }

            JsonValue list = data.Member(Member);
            if (list == null || list.Kind != JsonKind.Array || list.Items.Count > TextLimits.DirectoryMaxEntries)
            {
                return false;
            }

            foreach (JsonValue entry in list.Items)
            {
                if (entry.Kind != JsonKind.Object || entry.Members.Count != 2)
                {
                    return false;
                }

                string name;
                string userId;
                JsonValue nameValue = entry.Member(NameMember);
                JsonValue userValue = entry.Member(UserIdMember);
                if (nameValue == null || !nameValue.TryReadString(out name) || name.Length < 1 || name.Length > NameMaxLength)
                {
                    return false;
                }

                if (userValue == null || !userValue.TryReadString(out userId) || !TextKeys.IsId(userId))
                {
                    return false;
                }
            }

            return true;
        }

        /// <summary>
        /// `NAME_CONFLICT`: no two different people under the same name. Names are compared
        /// without regard to case, the way a reader would take them for the same.
        /// </summary>
        public static bool IsUnambiguous(string data)
        {
            JsonValue value;
            string problem;
            if (string.IsNullOrEmpty(data) || !JsonReader.TryRead(data, out value, out problem))
            {
                return true;
            }

            JsonValue list = value.Kind == JsonKind.Object ? value.Member(Member) : null;
            if (list == null || list.Kind != JsonKind.Array)
            {
                return true;
            }

            var seen = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            foreach (JsonValue entry in list.Items)
            {
                string name;
                string userId;
                if (entry.Kind != JsonKind.Object
                    || entry.Member(NameMember) == null
                    || entry.Member(UserIdMember) == null
                    || !entry.Member(NameMember).TryReadString(out name)
                    || !entry.Member(UserIdMember).TryReadString(out userId))
                {
                    continue;
                }

                string known;
                if (seen.TryGetValue(name, out known))
                {
                    if (!string.Equals(known, userId, StringComparison.Ordinal))
                    {
                        return false;
                    }
                }
                else
                {
                    seen.Add(name, userId);
                }
            }

            return true;
        }

        /// <summary>The list inside the stored data as JSON text, for the result of `field.read`.</summary>
        public static string ListText(string data)
        {
            var text = new JsonText().BeginArray();
            foreach (KeyValuePair<string, string> entry in Entries(data))
            {
                text.BeginObject().Member(NameMember, entry.Key).Member(UserIdMember, entry.Value).EndObject();
            }

            return text.EndArray().ToString();
        }

        /// <summary>The ids of the people the directory names. The name they go by does not matter.</summary>
        public static HashSet<string> People(string data)
        {
            var people = new HashSet<string>(StringComparer.Ordinal);
            foreach (KeyValuePair<string, string> entry in Entries(data))
            {
                people.Add(entry.Value);
            }

            return people;
        }

        /// <summary>Name and user id of every entry of the stored data. What cannot be read names nobody.</summary>
        private static List<KeyValuePair<string, string>> Entries(string data)
        {
            var entries = new List<KeyValuePair<string, string>>();
            JsonValue value;
            string problem;
            if (string.IsNullOrEmpty(data)
                || !JsonReader.TryRead(data, out value, out problem)
                || value.Kind != JsonKind.Object
                || value.Member(Member) == null
                || value.Member(Member).Kind != JsonKind.Array)
            {
                return entries;
            }

            foreach (JsonValue entry in value.Member(Member).Items)
            {
                string name;
                string userId;
                if (entry.Kind == JsonKind.Object
                    && entry.Member(NameMember) != null
                    && entry.Member(UserIdMember) != null
                    && entry.Member(NameMember).TryReadString(out name)
                    && entry.Member(UserIdMember).TryReadString(out userId))
                {
                    entries.Add(new KeyValuePair<string, string>(name, userId));
                }
            }

            return entries;
        }
    }
}
