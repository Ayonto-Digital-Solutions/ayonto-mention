using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;
using Ayonto.Mention.Ingest.TextRequests;

namespace Ayonto.Mention.Ingest.Tests.Text
{
    // The four accesses the plug-in has to the platform, as the model answers them. Each
    // call is described in one line before it does anything; the description names the
    // access path, so a test can say which index a request kind goes over.
    public sealed partial class FakePlatform
    {
        /// <summary>The rows of the tool table through the SYSTEM access.</summary>
        private sealed class RowsPort : ITextRows
        {
            private readonly FakePlatform _platform;

            public RowsPort(FakePlatform platform)
            {
                _platform = platform;
            }

            public IReadOnlyList<TextRow> Query(RowQuery query)
            {
                Transaction transaction = _platform.Service(Describe(query));
                if (query.Most <= 0 || query.Most > MostRowsOfAQuery)
                {
                    throw new InvalidOperationException("a query that names no upper bound, or one above the page the platform delivers");
                }

                Regex pattern = query.KeyPattern == null ? null : LikePattern(query.KeyPattern);
                var hits = new List<FakeRow>();
                foreach (FakeRow row in _platform.Visible(transaction))
                {
                    RowValues values = row.Values;
                    DateTime? expires = values.Time(TextColumns.ExpiresOn);
                    bool matches = (!query.Id.HasValue || row.Id == query.Id.Value)
                        && (query.Key == null || SameKey(row.Key, query.Key))
                        && (pattern == null || (row.Key != null && pattern.IsMatch(row.Key)))
                        && (query.KeyAfter == null
                            || (row.Key != null && CompareKeys(row.Key, query.KeyAfter) > 0))
                        && (!query.OwnerId.HasValue || row.OwnerId == query.OwnerId.Value)
                        && (!query.GenuineFor.HasValue
                            || (row.OwnerId == query.GenuineFor.Value && row.CreatedBy == query.GenuineFor.Value))
                        && (!query.Kind.HasValue || row.Kind == query.Kind.Value)
                        && (query.PlainHash == null
                            || string.Equals(values.Text(TextColumns.PlainHash), query.PlainHash, StringComparison.Ordinal))
                        && (query.SourceField == null
                            || string.Equals(values.Text(TextColumns.SourceField), query.SourceField, StringComparison.Ordinal))
                        && (!query.ExpiresAfter.HasValue || (expires.HasValue && expires.Value > query.ExpiresAfter.Value))
                        && (query.RecipientUserId == null
                            || string.Equals(values.Text(TextColumns.RecipientUserId), query.RecipientUserId, StringComparison.Ordinal))
                        && (!query.DeliveryRequestedAfter.HasValue
                            || (values.Time(TextColumns.DeliveryRequestedOn).HasValue
                                && values.Time(TextColumns.DeliveryRequestedOn).Value > query.DeliveryRequestedAfter.Value))
                        && (!query.EpisodeOpen.HasValue || values.Flag(TextColumns.EpisodeOpen) == query.EpisodeOpen.Value)
                        && (!query.ShareStatus.HasValue || values.Number(TextColumns.ShareStatus) == query.ShareStatus.Value)
                        && (query.ToEmpty == null
                            || values.Has(TextColumns.Markdown)
                            || !string.Equals(values.Text(TextColumns.PlainHash), query.ToEmpty.HashOfEmptyText, StringComparison.Ordinal)
                            || row.OwnerId != query.ToEmpty.NotOwnedBy
                            || row.CreatedBy != query.ToEmpty.NotOwnedBy)
                        && (query.ToRequestAgain == null || IsToRequestAgain(row, query.ToRequestAgain));
                    if (matches)
                    {
                        hits.Add(row);
                    }
                }

                if (query.Order == RowOrder.SavedOnDescending)
                {
                    hits.Sort((left, right) =>
                    {
                        DateTime leftSaved = left.Values.Time(TextColumns.SavedOn) ?? DateTime.MinValue;
                        DateTime rightSaved = right.Values.Time(TextColumns.SavedOn) ?? DateTime.MinValue;
                        int bySaved = rightSaved.CompareTo(leftSaved);
                        return bySaved != 0 ? bySaved : string.CompareOrdinal(left.Key, right.Key);
                    });
                }
                else if (query.Order == RowOrder.EpisodeDescending)
                {
                    hits.Sort((left, right) =>
                    {
                        int byEpisode = (right.Values.Number(TextColumns.Episode) ?? int.MinValue)
                            .CompareTo(left.Values.Number(TextColumns.Episode) ?? int.MinValue);
                        return byEpisode != 0 ? byEpisode : string.CompareOrdinal(left.Key, right.Key);
                    });
                }
                else if (query.Order == RowOrder.KeyAscending)
                {
                    hits.Sort((left, right) => CompareKeys(left.Key, right.Key));
                }
                else
                {
                    // Without an order the platform promises none. Backwards, so that nobody
                    // who needs one gets by without asking for it or sorting.
                    hits.Sort((left, right) => CompareKeys(right.Key, left.Key));
                }

                var rows = new List<TextRow>();
                for (int index = 0; index < hits.Count && index < query.Most; index++)
                {
                    FakeRow hit = hits[index];
                    var delivered = new RowValues();
                    if (query.Columns != null)
                    {
                        // Only what was asked for comes back.
                        foreach (string column in query.Columns)
                        {
                            if (hit.Values.Contains(column))
                            {
                                delivered[column] = hit.Values[column];
                            }
                        }
                    }

                    rows.Add(new TextRow(
                        hit.Id,
                        TextRow.VersionFrom(
                            _platform.DeliversRowVersions ? hit.Version : null,
                            _platform.DeliversVersionNumbers ? (object)long.Parse(hit.Version, CultureInfo.InvariantCulture) : null),
                        hit.OwnerId,
                        hit.CreatedBy,
                        hit.CreatedOn,
                        delivered));
                }

                return rows;
            }

            public Guid Create(RowValues values)
            {
                string kind = KindName(values.Number(TextColumns.Kind));
                string key = values.Text(TextColumns.Key);
                Transaction transaction = _platform.Service("rows.create " + kind + " " + key);
                if (values.Contains(TextColumns.PrimaryId) || values.Contains(TextColumns.Owner))
                {
                    // The server assigns the id, and the row belongs to who creates it.
                    throw new InvalidOperationException("a service row is created without an id and without an owner");
                }

                RowValues target = values.Copy();
                _platform.EnterDefaults(target);
                var context = new OperationContext();
                Guid initiator = _platform.InitiatorOf(transaction);
                _platform.RunStep(transaction, context, CreateMessage, 10, SystemUserId, initiator, true, call =>
                {
                    call.Target = target;
                });
                AddSystemAttributes(target, SystemUserId);
                _platform.RunStep(
                    transaction,
                    new OperationContext(),
                    CreateMessage,
                    20,
                    SystemUserId,
                    initiator,
                    true,
                    call =>
                    {
                        call.Target = target;
                    },
                    context);

                string problem;
                FakeRow stored = _platform.Insert(transaction, SystemUserId, target, out problem);
                if (stored == null)
                {
                    throw Lost(transaction, new RowConflictException(problem));
                }

                transaction.ServiceWrites.Add(new ServiceWrite { RowId = stored.Id, Kind = kind, Key = key });
                _platform.Written(transaction);
                return stored.Id;
            }

            public void Update(Guid id, RowValues changes, string version)
            {
                if (string.IsNullOrEmpty(version))
                {
                    // The platform refuses a write that depends on a version and names none.
                    throw new InvalidOperationException("a write that depends on a row version names none");
                }

                Change(id, changes, version);
            }

            public void UpdateLocking(Guid id, RowValues changes)
            {
                Change(id, changes, null);
            }

            private void Change(Guid id, RowValues changes, string ifVersion)
            {
                FakeRow row = _platform.Find(_platform.Current, id);
                string kind = row == null ? "missing" : KindName(row.Kind);
                string key = row == null ? id.ToString("D") : row.Key;
                Transaction transaction = _platform.Service(
                    "rows.update " + kind + " " + key + (ifVersion == null ? " without version" : " if version"));
                _platform.MustNotWait(transaction, id, null);

                // The row as it is now: a request that ran in between may have changed it.
                row = _platform.Find(transaction, id);
                if (row == null || (ifVersion != null && !string.Equals(row.Version, ifVersion, StringComparison.Ordinal)))
                {
                    throw Lost(transaction, new RowConflictException("the row was changed or deleted in the meantime"));
                }

                RowValues target = changes.Copy();
                _platform.RunStep(
                    transaction,
                    new OperationContext(),
                    UpdateMessage,
                    10,
                    SystemUserId,
                    _platform.InitiatorOf(transaction),
                    true,
                    call =>
                    {
                        call.Target = target;
                        call.TargetId = id;
                    });
                _platform.Change(transaction, row, target);
                transaction.ServiceWrites.Add(new ServiceWrite { RowId = id, Kind = kind, Key = key });
                _platform.Written(transaction);
            }

            public void Delete(Guid id, string ifVersion)
            {
                if (string.IsNullOrEmpty(ifVersion))
                {
                    throw new InvalidOperationException("a delete that depends on a row version names none");
                }

                FakeRow row = _platform.Find(_platform.Current, id);
                string kind = row == null ? "missing" : KindName(row.Kind);
                string key = row == null ? id.ToString("D") : row.Key;
                Transaction transaction = _platform.Service("rows.delete " + kind + " " + key);
                _platform.MustNotWait(transaction, id, null);

                row = _platform.Find(transaction, id);
                if (row == null || (ifVersion != null && !string.Equals(row.Version, ifVersion, StringComparison.Ordinal)))
                {
                    throw Lost(transaction, new RowConflictException("the row was changed or deleted in the meantime"));
                }

                _platform.RunStep(
                    transaction,
                    new OperationContext(),
                    DeleteMessage,
                    10,
                    SystemUserId,
                    _platform.InitiatorOf(transaction),
                    true,
                    call =>
                    {
                        call.TargetId = id;
                    });
                transaction.Writes[id] = null;
                transaction.ServiceWrites.Add(new ServiceWrite { RowId = id, Kind = kind, Key = key });
                _platform.Written(transaction);
            }

            private static bool IsToRequestAgain(FakeRow row, MentionsToRequestAgain wanted)
            {
                if (row.OwnerId != wanted.NotOwnedBy
                    || row.CreatedBy != wanted.NotOwnedBy
                    || row.Values.Number(TextColumns.EmailStatus) == ChannelStatuses.Sending)
                {
                    return true;
                }

                DateTime? requested = row.Values.Time(TextColumns.DeliveryRequestedOn);
                bool pending = row.Values.Number(TextColumns.ShareStatus) == ShareStatuses.Pending
                    || row.Values.Number(TextColumns.InAppStatus) == ChannelStatuses.Pending
                    || row.Values.Number(TextColumns.EmailStatus) == ChannelStatuses.Pending
                    || row.Values.Number(TextColumns.TeamsStatus) == ChannelStatuses.Pending;
                return pending && requested.HasValue && requested.Value < wanted.RequestedBefore;
            }

            private static string Describe(RowQuery query)
            {
                var text = new StringBuilder("rows.query");
                if (query.Id.HasValue)
                {
                    text.Append(" by id");
                }

                if (query.Key != null)
                {
                    text.Append(" by key ").Append(query.Key);
                }

                if (query.KeyPattern != null)
                {
                    text.Append(" by key range ").Append(query.KeyPattern);
                }

                if (query.KeyAfter != null)
                {
                    text.Append(" after cursor");
                }

                if (query.OwnerId.HasValue)
                {
                    text.Append(" by owner");
                }

                if (query.GenuineFor.HasValue)
                {
                    text.Append(" genuine");
                }

                if (query.Kind.HasValue)
                {
                    text.Append(" kind=").Append(KindName(query.Kind));
                }

                if (query.PlainHash != null)
                {
                    text.Append(" hash");
                }

                if (query.SourceField != null)
                {
                    text.Append(" field");
                }

                if (query.ExpiresAfter.HasValue)
                {
                    text.Append(" notExpired");
                }

                if (query.RecipientUserId != null)
                {
                    text.Append(" recipient");
                }

                if (query.DeliveryRequestedAfter.HasValue)
                {
                    text.Append(" withinCooldown");
                }

                if (query.EpisodeOpen.HasValue)
                {
                    text.Append(query.EpisodeOpen.Value ? " episodeOpen" : " episodeClosed");
                }

                if (query.ShareStatus.HasValue)
                {
                    text.Append(query.ShareStatus.Value == ShareStatuses.Granted ? " shareGranted" : " shareStatus");
                }

                if (query.ToEmpty != null)
                {
                    text.Append(" toEmpty");
                }

                if (query.ToRequestAgain != null)
                {
                    text.Append(" toRequestAgain");
                }

                if (query.Order != RowOrder.None)
                {
                    text.Append(" order=").Append(query.Order);
                }

                return text.Append(" top=").Append(query.Most.ToString(CultureInfo.InvariantCulture)).ToString();
            }
        }

        /// <summary>The most rows the platform delivers for one query without paging.</summary>
        public const int MostRowsOfAQuery = 5000;

        /// <summary>Whether a key matches a search pattern, the way the model's searches decide it.</summary>
        public static bool Like(string key, string pattern)
        {
            return LikePattern(pattern).IsMatch(key);
        }

        /// <summary>
        /// A search pattern as the database reads it: `%` any run of characters, `_` any
        /// one character, `[x]` the character itself. Without regard to case.
        /// </summary>
        private static Regex LikePattern(string pattern)
        {
            var text = new StringBuilder("^");
            for (int index = 0; index < pattern.Length; index++)
            {
                char character = pattern[index];
                if (character == '%')
                {
                    text.Append(".*");
                }
                else if (character == '_')
                {
                    text.Append('.');
                }
                else if (character == '[' && index + 2 < pattern.Length && pattern[index + 2] == ']')
                {
                    text.Append(Regex.Escape(pattern[index + 1].ToString()));
                    index += 2;
                }
                else
                {
                    text.Append(Regex.Escape(character.ToString()));
                }
            }

            return new Regex(
                text.Append('$').ToString(),
                RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.Singleline);
        }

        // Who started the chain of operations a write of the plug-in belongs to. The model
        // keeps it per transaction; a write of the plug-in never changes it.
        private readonly Dictionary<Transaction, Guid> _initiators = new Dictionary<Transaction, Guid>();

        private Guid InitiatorOf(Transaction transaction)
        {
            Guid initiator;
            return _initiators.TryGetValue(transaction, out initiator) ? initiator : SystemUserId;
        }

        /// <summary>Host records, by a query on the primary key.</summary>
        private sealed class HostsPort : IHostRecords
        {
            private readonly FakePlatform _platform;

            public HostsPort(FakePlatform platform)
            {
                _platform = platform;
            }

            public HostRecord Find(HostColumn column, string recordId, Guid? asUser)
            {
                Transaction transaction = _platform.Service(
                    "hosts.query " + column.Table + " by primary key as " + (asUser.HasValue ? "user" : "system"));
                FakeHostTable table;
                if (!_platform._tables.TryGetValue(column.Table, out table)
                    || !table.Columns.ContainsKey(column.Column)
                    || !table.HasAuditColumns)
                {
                    throw Lost(transaction, new FakeFault("the query names a table or a column that does not exist"));
                }

                if (asUser.HasValue && !_platform.KnownUser(transaction, asUser.Value).Privileges.Contains(table.ReadPrivilege))
                {
                    // A query without the privilege is an error, not an empty answer.
                    throw Lost(transaction, new FakeFault("the user lacks the Read privilege on the table"));
                }

                FakeHostRecord record;
                if (!table.Records.TryGetValue(new Guid(recordId), out record))
                {
                    return null;
                }

                if (asUser.HasValue && !table.OrganizationOwned && !record.Readers.Contains(asUser.Value))
                {
                    return null;
                }

                string text;
                record.Text.TryGetValue(column.Column, out text);
                FakeHostColumn asked = table.Columns[column.Column];
                if (asUser.HasValue && asked.SecuredFact == true && !asked.Readers.Contains(asUser.Value))
                {
                    // The row comes all the same. Only the column without the right is empty.
                    text = null;
                }

                return new HostRecord(text, record.CreatedBy, record.CreatedOn, record.ModifiedBy, record.ModifiedOn);
            }

            public HostUser FindUser(Guid userId, Guid asUser)
            {
                Transaction transaction = _platform.Service("hosts.user by primary key as user");
                if (!_platform.KnownUser(transaction, asUser).Privileges.Contains(FakeUser.ReadPrivilege))
                {
                    throw Lost(transaction, new FakeFault("the user lacks the Read privilege on the table of users"));
                }

                FakeUser user;
                return _platform._users.TryGetValue(userId, out user) && !user.HiddenFrom.Contains(asUser)
                    ? new HostUser(user.DisabledFact, user.IsApplication, user.AccessMode)
                    : null;
            }
        }

        /// <summary>Questions about rights, as SYSTEM.</summary>
        private sealed class RightsPort : IRights
        {
            private readonly FakePlatform _platform;

            public RightsPort(FakePlatform platform)
            {
                _platform = platform;
            }

            public bool HasPrivilege(Guid userId, string privilegeName)
            {
                Transaction transaction = _platform.Service("rights.privilege " + privilegeName);
                if (string.IsNullOrEmpty(privilegeName))
                {
                    throw Lost(transaction, new FakeFault("no such privilege"));
                }

                return _platform.KnownUser(transaction, userId).Privileges.Contains(privilegeName);
            }

            public RecordAccess Access(Guid userId, HostColumn column, string recordId)
            {
                Transaction transaction = _platform.Service("rights.access " + column.Table);
                FakeUser user = _platform.KnownUser(transaction, userId);
                FakeHostTable table;
                FakeHostRecord record;
                if (!_platform._tables.TryGetValue(column.Table, out table)
                    || table.OrganizationOwned
                    || !table.Records.TryGetValue(new Guid(recordId), out record))
                {
                    // No record, or a table whose rows have no owner: the access query has no answer.
                    throw Lost(transaction, new FakeFault("the access query names nothing it can answer for"));
                }

                return new RecordAccess(
                    record.Readers.Contains(userId) && user.Privileges.Contains(table.ReadPrivilege),
                    record.Writers.Contains(userId) && user.Privileges.Contains(table.WritePrivilege),
                    record.Sharers.Contains(userId));
            }

            public bool IsActiveUser(Guid userId)
            {
                _platform.Service("rights.user");
                FakeUser user;
                return _platform._users.TryGetValue(userId, out user) && user.Active;
            }
        }

        /// <summary>The metadata, as SYSTEM and without a cache.</summary>
        private sealed class MetadataPort : IHostMetadataSource
        {
            private readonly FakePlatform _platform;

            public MetadataPort(FakePlatform platform)
            {
                _platform = platform;
            }

            public HostColumnFacts Find(string table, string column)
            {
                _platform.Service("metadata.query " + table + "|" + column);
                FakeHostTable found;
                if (!_platform._tables.TryGetValue(table, out found))
                {
                    // A table that does not exist is an empty answer.
                    return null;
                }

                // The answer in the words of the metadata; what they mean the plug-in decides.
                var columns = new List<string>();
                if (found.HasAuditColumns)
                {
                    columns.AddRange(HostColumn.AuditColumns);
                }

                var facts = new HostColumnFacts
                {
                    Table = table,
                    Column = column,
                    TableType = found.TableType,
                    HasDataProvider = found.HasDataProvider,
                    Ownership = found.Ownership,
                    PrimaryIdColumn = table + "id",
                    ColumnsFound = columns,
                    ReadPrivilege = found.ReadPrivilege,
                    WritePrivilege = found.WritePrivilege,
                    CreatePrivilege = found.CreatePrivilege,
                };

                FakeHostColumn host;
                if (found.Columns.TryGetValue(column, out host))
                {
                    // A column that does not exist is simply not among those found.
                    columns.Add(column);
                    facts.ColumnType = host.Type;
                    facts.ColumnOf = host.Of;
                    facts.ValidForRead = host.ValidForRead;
                    facts.Format = host.Format;
                    facts.FormatName = host.FormatName;
                    facts.Secured = host.SecuredFact;
                }

                return facts;
            }

            public bool KeyIndexActive()
            {
                _platform.Service("metadata.keyindex");
                return _platform.KeyIndexActive;
            }
        }
    }
}
