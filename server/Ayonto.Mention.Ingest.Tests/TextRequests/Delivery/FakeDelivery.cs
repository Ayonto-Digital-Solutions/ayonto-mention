using System;
using System.Collections.Generic;
using System.Linq;
using Ayonto.Mention.Ingest.TextRequests;

namespace Ayonto.Mention.Ingest.Tests.Text
{
    /// <summary>What a record shares with one person himself: any set of rights, by name.</summary>
    public static class ShareRights
    {
        public const string Read = "read";
        public const string Write = "write";
    }

    /// <summary>
    /// A model of what the delivery of mentions meets on the platform: host tables with
    /// names and records, people with their roles, shares, the address and the language of
    /// the environment, and everything that was sent.
    ///
    /// Every access is announced to the <see cref="FakePlatform"/> it belongs to, so it is
    /// in the list of calls, `BeforeCall` runs before it and `FailWhen` lets it fail. A call
    /// that failed is a call that did nothing; one that did its work and fails all the same
    /// is what <see cref="FailsAfterwards"/> is for.
    ///
    /// **It is strict where the platform is.** Asking for the rights of somebody who does
    /// not exist, or at a record that is gone, fails; so do sharing it and taking it back.
    /// A share has an effect only with a role that lets somebody read the table.
    /// </summary>
    public sealed class FakeDelivery : IDeliveryPlatform
    {
        public const string AskTable = "delivery.table";
        public const string AskRecord = "delivery.record";
        public const string AskPerson = "delivery.person";
        public const string AskLanguage = "delivery.language";
        public const string AskBaseLanguage = "delivery.baseLanguage";
        public const string AskAddress = "delivery.address";
        public const string AskAccess = "delivery.access";
        public const string AskShare = "delivery.share";
        public const string AskHasTable = "delivery.hasTable";
        public const string Grant = "delivery.grant";
        public const string TakeBack = "delivery.revoke";
        public const string Send = "delivery.notify";
        public const string Create = "delivery.createRow";

        private readonly FakePlatform _platform;
        private readonly Dictionary<string, SortedSet<string>> _shares =
            new Dictionary<string, SortedSet<string>>(StringComparer.Ordinal);

        public FakeDelivery(FakePlatform platform)
        {
            _platform = platform;
            platform.Delivery = this;
            NotificationId = new Guid("77777777-7777-4777-8777-777777777777");
        }

        /// <summary>The host tables there are, by logical name.</summary>
        public Dictionary<string, DeliveryTable> Tables { get; } = new Dictionary<string, DeliveryTable>(StringComparer.Ordinal);

        /// <summary>The name of each record there is, by table and id.</summary>
        public Dictionary<string, string> Records { get; } = new Dictionary<string, string>(StringComparer.Ordinal);

        public Dictionary<Guid, DeliveryPerson> People { get; } = new Dictionary<Guid, DeliveryPerson>();

        public Dictionary<Guid, int?> Languages { get; } = new Dictionary<Guid, int?>();

        /// <summary>Who can read every record without a share, for example as its owner.</summary>
        public HashSet<Guid> Readers { get; } = new HashSet<Guid>();

        /// <summary>Whose roles let them read the table: only for them a share has an effect.</summary>
        public HashSet<Guid> WithRole { get; } = new HashSet<Guid>();

        /// <summary>Who may share the records.</summary>
        public HashSet<Guid> Sharers { get; } = new HashSet<Guid>();

        /// <summary>The tables that belong to no host, by name: the one of the Teams solution.</summary>
        public HashSet<string> OtherTables { get; } = new HashSet<string>(StringComparer.Ordinal);

        public string Address { get; set; } = "https://org.example.com";

        public int? Language { get; set; } = 1033;

        public Guid? NotificationId { get; set; }

        /// <summary>The call did what it was asked to, and reports an error all the same.</summary>
        public Func<string, bool> FailsAfterwards { get; set; }

        public List<InAppMessage> Notifications { get; } = new List<InAppMessage>();

        public List<KeyValuePair<string, IReadOnlyList<KeyValuePair<string, string>>>> Created { get; } =
            new List<KeyValuePair<string, IReadOnlyList<KeyValuePair<string, string>>>>();

        /// <summary>Everything the plug-in did or tried to do, in order: one name per deed.</summary>
        public List<string> Deeds { get; } = new List<string>();

        /// <summary>Hears of every deed before it can fail, with everything it was given.</summary>
        public Action<string> Announce { get; set; }

        public DeliveryTable AddTable(string name, string column, string label, string columnLabel)
        {
            var table = new DeliveryTable
            {
                Table = name,
                PrimaryIdColumn = name + "id",
                PrimaryNameColumn = "name",
                Ownership = "UserOwned",
                ReadPrivilege = "prvRead" + name,
                SecuredColumns = new string[0],
                TableLabels = new Dictionary<int, string> { { 1033, label } },
                ColumnLabels = new Dictionary<int, string> { { 1033, columnLabel } },
            };
            Tables[name] = table;
            return table;
        }

        public void AddRecord(string table, string recordId, string name)
        {
            Records[RecordKey(table, new Guid(recordId))] = name;
        }

        public void RemoveRecord(string table, string recordId)
        {
            Records.Remove(RecordKey(table, new Guid(recordId)));
        }

        /// <summary>The rights a record shares with a person himself. None: an empty set.</summary>
        public SortedSet<string> Shared(string table, string recordId, Guid userId)
        {
            string key = RecordKey(table, new Guid(recordId)) + "|" + userId.ToString("D");
            SortedSet<string> rights;
            if (!_shares.TryGetValue(key, out rights))
            {
                rights = new SortedSet<string>(StringComparer.Ordinal);
                _shares[key] = rights;
            }

            return rights;
        }

        public DeliveryTable FindTable(string table, string column)
        {
            return Do(AskTable + " " + table + "|" + column, () =>
            {
                DeliveryTable found;
                return Tables.TryGetValue(table, out found) ? found : null;
            });
        }

        public DeliveryRecord FindRecord(DeliveryTable table, Guid recordId, string nameColumn)
        {
            return Do(AskRecord + " " + table.Table + " " + (nameColumn ?? "without name"), () =>
            {
                string name;
                return Records.TryGetValue(RecordKey(table.Table, recordId), out name)
                    ? new DeliveryRecord(nameColumn == null ? null : name)
                    : null;
            });
        }

        public DeliveryPerson FindPerson(Guid userId)
        {
            return Do(AskPerson + " " + userId.ToString("D"), () =>
            {
                DeliveryPerson person;
                return People.TryGetValue(userId, out person) ? person : null;
            });
        }

        public int? LanguageOf(Guid userId)
        {
            return Do(AskLanguage, () =>
            {
                int? language;
                return Languages.TryGetValue(userId, out language) ? language : null;
            });
        }

        public int? BaseLanguage()
        {
            return Do(AskBaseLanguage, () => Language);
        }

        public string WebApplication()
        {
            return Do(AskAddress, () => Address);
        }

        public DeliveryAccess AccessOf(Guid userId, DeliveryTable table, Guid recordId)
        {
            return Do(AskAccess + " " + userId.ToString("D"), () =>
            {
                MustExist(userId, table, recordId);
                bool read = Readers.Contains(userId)
                    || (WithRole.Contains(userId)
                        && Shared(table.Table, recordId.ToString("D"), userId).Contains(ShareRights.Read));
                return new DeliveryAccess(read, Sharers.Contains(userId));
            });
        }

        public OwnShare ShareWith(Guid userId, DeliveryTable table, Guid recordId)
        {
            return Do(AskShare + " " + userId.ToString("D"), () =>
            {
                MustExist(null, table, recordId);
                SortedSet<string> rights = Shared(table.Table, recordId.ToString("D"), userId);
                bool read = rights.Contains(ShareRights.Read);
                return new OwnShare(read, rights.Count > (read ? 1 : 0));
            });
        }

        public void GrantRead(Guid userId, DeliveryTable table, Guid recordId)
        {
            Deed("grantRead", "grantRead", Grant + " " + userId.ToString("D"), () =>
            {
                MustExist(userId, table, recordId);
                Shared(table.Table, recordId.ToString("D"), userId).Add(ShareRights.Read);
            });
        }

        public void Revoke(Guid userId, DeliveryTable table, Guid recordId)
        {
            Deed("revokeRead", "revokeRead", TakeBack + " " + userId.ToString("D"), () =>
            {
                MustExist(userId, table, recordId);
                Shared(table.Table, recordId.ToString("D"), userId).Clear();
            });
        }

        public Guid? Notify(InAppMessage message)
        {
            Deed(
                "notify",
                DeliveryWorld.NotifyLine(message.Title, message.Body, message.Link, message.ActionText, message.TtlSeconds),
                Send,
                () => Notifications.Add(message));
            return NotificationId;
        }

        public bool HasTable(string table)
        {
            return Do(AskHasTable + " " + table, () => OtherTables.Contains(table));
        }

        public void CreateRow(string table, IReadOnlyList<KeyValuePair<string, string>> columns)
        {
            string line = "createTeamsMessage " + string.Join(" | ", columns.Select(column => column.Key + "=" + column.Value));
            Deed("createTeamsMessage", line, Create + " " + table, () =>
            {
                if (!OtherTables.Contains(table))
                {
                    throw _platform.ServiceFault("there is no table " + table);
                }

                Created.Add(new KeyValuePair<string, IReadOnlyList<KeyValuePair<string, string>>>(table, columns));
            });
        }

        private void Deed(string name, string line, string description, Action work)
        {
            Deeds.Add(name);
            if (Announce != null)
            {
                Announce(line);
            }

            Do<object>(description, () =>
            {
                work();
                return null;
            });
        }

        private T Do<T>(string description, Func<T> work)
        {
            _platform.ServiceCall(description);
            T answer = work();
            if (FailsAfterwards != null && FailsAfterwards(description))
            {
                throw _platform.ServiceFault("the answer to " + description + " never came");
            }

            return answer;
        }

        private void MustExist(Guid? userId, DeliveryTable table, Guid recordId)
        {
            if (!Records.ContainsKey(RecordKey(table.Table, recordId)))
            {
                throw _platform.ServiceFault("the record does not exist");
            }

            if (userId.HasValue && !People.ContainsKey(userId.Value))
            {
                throw _platform.ServiceFault("the user does not exist");
            }
        }

        private static string RecordKey(string table, Guid recordId)
        {
            return table + "|" + recordId.ToString("D");
        }
    }
}
