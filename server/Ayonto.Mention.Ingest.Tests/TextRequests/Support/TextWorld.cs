using System;
using System.Globalization;
using Ayonto.Mention.Ingest.TextRequests;
using Xunit;

namespace Ayonto.Mention.Ingest.Tests.Text
{
    /// <summary>How a request ended, as the client reads it off the row it retrieves.</summary>
    internal sealed class TextAnswer
    {
        public TextAnswer(Guid id, RowValues row)
        {
            Id = id;
            Row = row;
        }

        public Guid Id { get; }

        /// <summary>The row as the retrieve delivered it.</summary>
        public RowValues Row { get; }

        public bool Done
        {
            get { return Row.Number(TextColumns.RequestStatus) == RequestStatuses.Done; }
        }

        public bool Rejected
        {
            get { return Row.Number(TextColumns.RequestStatus) == RequestStatuses.Rejected; }
        }

        public string Code
        {
            get { return Row.Text(TextColumns.ErrorCode); }
        }

        public string ResultText
        {
            get { return Row.Text(TextColumns.Result); }
        }

        public TestJson Result
        {
            get { return ResultText == null ? null : TestJson.Parse(ResultText); }
        }

        public void AssertDone()
        {
            Assert.True(Done, "expected done, got " + (Code ?? "no status"));
            Assert.Null(Code);
        }

        public void AssertRejected(string code)
        {
            Assert.True(Rejected, "expected " + code + ", got " + (Done ? "done" : "no status"));
            Assert.Equal(code, Code);
        }
    }

    /// <summary>
    /// The small world most tests start from: one host table with one supported text
    /// column and one record, four users, and the column enabled. A test changes what it
    /// is about and leaves the rest.
    /// </summary>
    internal sealed class TextWorld
    {
        public const string Table = "account";
        public const string Field = "description";
        public const string RecordId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
        public const string DraftId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
        public const string Plain = "Hallo Welt";
        public const string Markdown = "**Hallo** Welt";

        public static readonly Guid Caller = new Guid("11111111-1111-4111-8111-111111111111");
        public static readonly Guid Other = new Guid("22222222-2222-4222-8222-222222222222");
        public static readonly Guid Admin = new Guid("33333333-3333-4333-8333-333333333333");
        public static readonly Guid Stranger = new Guid("44444444-4444-4444-8444-444444444444");
        public static readonly DateTime Start = new DateTime(2026, 12, 22, 19, 30, 0, DateTimeKind.Utc);

        private int _requests;

        public TextWorld(bool enabled = true)
        {
            Platform = new FakePlatform(Start);
            Platform.AddUser(Caller);
            Platform.AddUser(Other);
            Platform.AddUser(Admin, admin: true);
            Platform.AddUser(Stranger);
            Account = Platform.AddTable(Table);
            Account.AddColumn(Field);
            Record = Account.AddRecord(new Guid(RecordId), Field, Plain, Other, Start.AddDays(-30));
            GrantHost(Caller, true, true, true);
            if (enabled)
            {
                Settings("{\"enabled\":true}");
            }
        }

        public FakePlatform Platform { get; }

        public FakeHostTable Account { get; }

        public FakeHostRecord Record { get; }

        public DateTime Now
        {
            get { return Platform.Now; }
        }

        public static string Id(Guid id)
        {
            return id.ToString("D", CultureInfo.InvariantCulture);
        }

        /// <summary>The rights of a user on the host table and on the one record.</summary>
        public void GrantHost(Guid userId, bool read, bool write, bool create)
        {
            FakeUser user = Platform.User(userId);
            Set(user.Privileges, Account.ReadPrivilege, read);
            Set(user.Privileges, Account.WritePrivilege, write);
            Set(user.Privileges, Account.CreatePrivilege, create);
            if (read)
            {
                Record.Readers.Add(userId);
            }
            else
            {
                Record.Readers.Remove(userId);
            }

            if (write)
            {
                Record.Writers.Add(userId);
            }
            else
            {
                Record.Writers.Remove(userId);
            }
        }

        /// <summary>The host record gets another text, saved by this user at this moment.</summary>
        public void SaveHost(string text, Guid by, DateTime on)
        {
            Record.Text[Field] = text;
            Record.ModifiedBy = by;
            Record.ModifiedOn = on;
        }

        // ---- rows as they lie there before a test ----------------------------------------

        public FakeRow Settings(string data, int version = 1, Guid? owner = null, DateTime? createdOn = null)
        {
            return Platform.AddRow(
                RowKinds.Settings,
                TextKeys.Settings(Table, Field),
                owner ?? FakePlatform.SystemUserId,
                new RowValues()
                    .Set(TextColumns.RecordTable, Table)
                    .Set(TextColumns.SourceField, Field)
                    .Set(TextColumns.Data, data)
                    .Set(TextColumns.Version, version)
                    .Set(TextColumns.ActorUserId, Id(Admin))
                    .Set(TextColumns.SavedOn, Start.AddDays(-20)),
                createdOn ?? Start.AddDays(-21));
        }

        public FakeRow FieldState(
            string markdown,
            string plain,
            int version,
            Guid? actor = null,
            DateTime? staleSince = null,
            Guid? owner = null,
            string recordId = RecordId)
        {
            return Platform.AddRow(
                RowKinds.Fieldstate,
                TextKeys.FieldState(Table, recordId, Field),
                owner ?? FakePlatform.SystemUserId,
                new RowValues()
                    .Set(TextColumns.RecordTable, Table)
                    .Set(TextColumns.RecordId, recordId)
                    .Set(TextColumns.SourceField, Field)
                    .Set(TextColumns.Markdown, markdown)
                    .Set(TextColumns.PlainHash, PlainText.Hash(plain))
                    .Set(TextColumns.Version, version)
                    .Set(TextColumns.RulesVersion, TextRules.RulesVersion)
                    .Set(TextColumns.ActorUserId, Id(actor ?? Other))
                    .Set(TextColumns.Data, "{\"directory\":[]}")
                    .Set(TextColumns.SavedOn, Start.AddDays(-3))
                    .Set(TextColumns.StaleSince, staleSince.HasValue ? (object)staleSince.Value : null));
        }

        /// <summary>A draft of a user for the record: the Markdown, and the plain text it stands for.</summary>
        public FakeRow Draft(
            Guid user,
            string markdown,
            string plain,
            int sequence = 1,
            int? baseVersion = null,
            DateTime? savedOn = null,
            DateTime? expiresOn = null,
            Guid? owner = null)
        {
            return Platform.AddRow(
                RowKinds.Draft,
                TextKeys.Draft(Table, RecordId, Field, Id(user)),
                owner ?? FakePlatform.SystemUserId,
                DraftColumns(user, markdown, plain, sequence, baseVersion, savedOn, expiresOn)
                    .Set(TextColumns.RecordId, RecordId));
        }

        /// <summary>A draft of a user for a record that is not saved yet.</summary>
        public FakeRow UnboundDraft(
            Guid user,
            string markdown,
            string plain,
            string draftId = DraftId,
            int sequence = 1,
            DateTime? savedOn = null,
            DateTime? expiresOn = null,
            Guid? owner = null,
            int? baseVersion = null)
        {
            return Platform.AddRow(
                RowKinds.Draft,
                TextKeys.UnboundDraft(Id(user), Table, draftId, Field),
                owner ?? FakePlatform.SystemUserId,
                DraftColumns(user, markdown, plain, sequence, baseVersion, savedOn, expiresOn)
                    .Set(TextColumns.DraftId, draftId));
        }

        /// <summary>
        /// Switches mentions on for the column. `more` are further members of `mentions`,
        /// each with a comma in front.
        /// </summary>
        public void EnableMentions(string more = "")
        {
            Platform.RowByKey(TextKeys.Settings(Table, Field)).Values[TextColumns.Data] =
                "{\"enabled\":true,\"mentions\":{\"enabled\":true" + more + "}}";
        }

        /// <summary>
        /// A mention of a person that was registered some time ago: by default yesterday, with
        /// the in-app notification delivered and no other channel switched on.
        /// </summary>
        public FakeRow Mention(
            Guid recipient,
            int episode = 1,
            bool open = true,
            DateTime? requestedOn = null,
            string field = Field,
            string recordId = RecordId,
            Guid? owner = null,
            int inApp = ChannelStatuses.Delivered,
            Guid? actor = null)
        {
            return Platform.AddRow(
                RowKinds.Mention,
                TextKeys.Mention(Table, recordId, field, Id(recipient), episode),
                owner ?? FakePlatform.SystemUserId,
                new RowValues()
                    .Set(TextColumns.RecordTable, Table)
                    .Set(TextColumns.RecordId, recordId)
                    .Set(TextColumns.SourceField, field)
                    .Set(TextColumns.ActorUserId, Id(actor ?? Admin))
                    .Set(TextColumns.RecipientUserId, Id(recipient))
                    .Set(TextColumns.EventId, MentionEventId.Create(Table, recordId, field, Id(recipient), episode))
                    .Set(TextColumns.Episode, episode)
                    .Set(TextColumns.EpisodeOpen, open)
                    .Set(TextColumns.InAppStatus, inApp)
                    .Set(TextColumns.EmailStatus, ChannelStatuses.Notrequested)
                    .Set(TextColumns.TeamsStatus, ChannelStatuses.Notrequested)
                    .Set(TextColumns.ShareStatus, ShareStatuses.None)
                    .Set(TextColumns.Data, "{\"texts\":{},\"delivery\":{}}")
                    .Set(TextColumns.DeliveryRequestedOn, requestedOn ?? Now.AddHours(-23)));
        }

        /// <summary>Open mentions of people nobody has heard of.</summary>
        public void OpenMentions(int count)
        {
            for (int index = 0; index < count; index++)
            {
                Mention(Person(index));
            }
        }

        /// <summary>The id of a person there is no user for.</summary>
        public static Guid Person(int index)
        {
            return new Guid("e0000000-0000-4000-8000-" + index.ToString("x12", CultureInfo.InvariantCulture));
        }

        public FakeRow MentionRow(Guid recipient, int episode = 1, string field = Field)
        {
            return Platform.RowByKey(TextKeys.Mention(Table, RecordId, field, Id(recipient), episode));
        }

        public FakeRow Usage(Guid user, int size, Guid? owner = null)
        {
            return Platform.AddRow(
                RowKinds.Usage,
                TextKeys.Usage(Id(user), Now),
                owner ?? FakePlatform.SystemUserId,
                new RowValues()
                    .Set(TextColumns.ActorUserId, Id(user))
                    .Set(TextColumns.Size, size)
                    .Set(TextColumns.SavedOn, Now.AddMinutes(-2))
                    .Set(TextColumns.ExpiresOn, Now.Date.AddHours(TextLimits.UsageRowTtlHours)));
        }

        /// <summary>A request row of a user that was processed some time ago.</summary>
        public FakeRow OldRequest(Guid user, DateTime? expiresOn)
        {
            _requests++;
            var id = new Guid("0e000000-0000-4000-8000-" + _requests.ToString("x12", CultureInfo.InvariantCulture));
            return Platform.AddRow(
                RowKinds.Request,
                TextKeys.Request(Id(id)),
                user,
                new RowValues()
                    .Set(TextColumns.RequestKind, RequestKinds.FieldRead)
                    .Set(TextColumns.RequestStatus, RequestStatuses.Done)
                    .Set(TextColumns.ExpiresOn, expiresOn.HasValue ? (object)expiresOn.Value : null));
        }

        // ---- requests ------------------------------------------------------------------

        /// <summary>The six columns every request sets, with an id of its own.</summary>
        public RowValues Request(int requestKind)
        {
            _requests++;
            var id = new Guid("0f000000-0000-4000-8000-" + _requests.ToString("x12", CultureInfo.InvariantCulture));
            string key = TextKeys.Request(Id(id));
            return new RowValues()
                .Set(TextColumns.PrimaryId, id)
                .Set(TextColumns.Key, key)
                .Set(TextColumns.Name, key)
                .Set(TextColumns.Kind, RowKinds.Request)
                .Set(TextColumns.SchemaVersion, TextRules.SchemaVersion)
                .Set(TextColumns.RequestKind, requestKind);
        }

        /// <summary>A request that names table and column.</summary>
        public RowValues ColumnRequest(int requestKind)
        {
            return Request(requestKind).Set(TextColumns.RecordTable, Table).Set(TextColumns.SourceField, Field);
        }

        /// <summary>A request that names table, column and the record.</summary>
        public RowValues RecordRequest(int requestKind)
        {
            return ColumnRequest(requestKind).Set(TextColumns.RecordId, RecordId);
        }

        public RowValues SaveDraft(string markdown, string plain, int sequence = 1, int? baseVersion = null)
        {
            return RecordRequest(RequestKinds.DraftSave)
                .Set(TextColumns.PlainHash, PlainText.Hash(plain))
                .Set(TextColumns.Sequence, sequence)
                .Set(TextColumns.RulesVersion, TextRules.RulesVersion)
                .Set(TextColumns.Version, baseVersion.HasValue ? (object)baseVersion.Value : null)
                .Set(TextColumns.Markdown, markdown);
        }

        public RowValues SaveUnboundDraft(
            string markdown,
            string plain,
            string draftId = DraftId,
            int sequence = 1,
            int? baseVersion = null)
        {
            return ColumnRequest(RequestKinds.DraftSave)
                .Set(TextColumns.DraftId, draftId)
                .Set(TextColumns.PlainHash, PlainText.Hash(plain))
                .Set(TextColumns.Sequence, sequence)
                .Set(TextColumns.RulesVersion, TextRules.RulesVersion)
                .Set(TextColumns.Version, baseVersion.HasValue ? (object)baseVersion.Value : null)
                .Set(TextColumns.Markdown, markdown);
        }

        public RowValues Commit(int? baseVersion = null, int? sequence = null)
        {
            return RecordRequest(RequestKinds.DraftCommit)
                .Set(TextColumns.Version, baseVersion.HasValue ? (object)baseVersion.Value : null)
                .Set(TextColumns.Sequence, sequence.HasValue ? (object)sequence.Value : null);
        }

        public RowValues Bind(string draftId = DraftId)
        {
            return RecordRequest(RequestKinds.DraftBind).Set(TextColumns.DraftId, draftId);
        }

        public RowValues Register(Guid recipient)
        {
            return RecordRequest(RequestKinds.MentionRegister).Set(TextColumns.RecipientUserId, Id(recipient));
        }

        /// <summary>The stored form of a directory that names these people.</summary>
        public static string Directory(params Guid[] people)
        {
            var entries = new System.Collections.Generic.List<string>();
            foreach (Guid person in people)
            {
                entries.Add("{\"name\":\"Person " + entries.Count + "\",\"userId\":\"" + Id(person) + "\"}");
            }

            return "{\"directory\":[" + string.Join(",", entries) + "]}";
        }

        public RowValues SaveSettings(string data, int? version = null)
        {
            return ColumnRequest(RequestKinds.SettingsSave)
                .Set(TextColumns.Data, data)
                .Set(TextColumns.Version, version.HasValue ? (object)version.Value : null);
        }

        /// <summary>Sends the request and reads its row back, as the control does.</summary>
        public TextAnswer Send(Guid user, RowValues request)
        {
            Guid id = Platform.Create(user, request);
            return new TextAnswer(id, Platform.Retrieve(user, id));
        }

        /// <summary>Sends a request that must fail as an exception, and returns the error.</summary>
        public FakeRequestError Refused(Guid user, RowValues request)
        {
            return Assert.Throws<FakeRequestError>(() => Platform.Create(user, request));
        }

        public FakeRow FieldStateRow()
        {
            return Platform.RowByKey(TextKeys.FieldState(Table, RecordId, Field));
        }

        public FakeRow DraftRow(Guid user)
        {
            return Platform.RowByKey(TextKeys.Draft(Table, RecordId, Field, Id(user)));
        }

        public FakeRow UnboundDraftRow(Guid user, string draftId = DraftId)
        {
            return Platform.RowByKey(TextKeys.UnboundDraft(Id(user), Table, draftId, Field));
        }

        public FakeRow UsageRow(Guid user)
        {
            return Platform.RowByKey(TextKeys.Usage(Id(user), Now));
        }

        /// <summary>Everything but request rows: what a rejection must leave as it is.</summary>
        public string ServiceRows()
        {
            return Platform.Fingerprint(row => row.Kind != RowKinds.Request);
        }

        private RowValues DraftColumns(
            Guid user,
            string markdown,
            string plain,
            int sequence,
            int? baseVersion,
            DateTime? savedOn,
            DateTime? expiresOn)
        {
            DateTime saved = savedOn ?? Now.AddSeconds(-5);
            const string data = "{\"directory\":[]}";
            return new RowValues()
                .Set(TextColumns.RecordTable, Table)
                .Set(TextColumns.SourceField, Field)
                .Set(TextColumns.ActorUserId, Id(user))
                .Set(TextColumns.PlainHash, PlainText.Hash(plain))
                .Set(TextColumns.Sequence, sequence)
                .Set(TextColumns.RulesVersion, TextRules.RulesVersion)
                .Set(TextColumns.Version, baseVersion.HasValue ? (object)baseVersion.Value : null)
                .Set(TextColumns.Markdown, markdown)
                .Set(TextColumns.Data, data)
                .Set(TextColumns.Size, ((markdown ?? string.Empty).Length + data.Length) * 2)
                .Set(TextColumns.SavedOn, saved)
                .Set(TextColumns.ExpiresOn, expiresOn ?? saved.AddHours(TextLimits.DraftTtlHours));
        }

        private static void Set(System.Collections.Generic.HashSet<string> privileges, string name, bool held)
        {
            if (held)
            {
                privileges.Add(name);
            }
            else
            {
                privileges.Remove(name);
            }
        }
    }
}
