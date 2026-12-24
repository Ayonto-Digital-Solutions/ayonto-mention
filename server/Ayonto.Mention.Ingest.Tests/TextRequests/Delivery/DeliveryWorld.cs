using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Ayonto.Mention.Ingest.TextRequests;

namespace Ayonto.Mention.Ingest.Tests.Text
{
    /// <summary>
    /// One environment for the tests of the delivery: the model of the tool table, the
    /// model of everything the delivery reaches beyond it, and what happened in both, in
    /// one list and in order.
    /// </summary>
    public sealed class DeliveryWorld
    {
        public const string FailedWrite = "write failed";
        public const string RecordName = "Example Ltd";
        public const string ActorName = "Erika Muster";
        public const string Queue = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1";

        public const string AllOn =
            "{\"enabled\":true,\"mentions\":{\"enabled\":true,\"inApp\":{\"enabled\":true},\"email\":{\"enabled\":true,"
            + "\"senderQueueId\":\"" + Queue + "\"},"
            + "\"teams\":{\"enabled\":true},\"share\":{\"enabled\":true}}}";

        public static readonly Guid Actor = new Guid("11111111-1111-4111-8111-111111111111");
        public static readonly Guid Recipient = new Guid("55555555-5555-4555-8555-555555555555");

        private readonly List<string> _done = new List<string>();
        private RowValues _beforeWrite;
        private bool _ifUnchanged;

        public DeliveryWorld(string now)
            : this(Time(now))
        {
        }

        public DeliveryWorld(DateTime now)
        {
            Platform = new FakePlatform(now);
            Delivery = new FakeDelivery(Platform) { Announce = Did };
            Platform.BeforeCall = Watch;
        }

        /// <summary>
        /// The usual case: every channel but the e-mail waits, or those that are named; an
        /// e-mail could be sent. Somebody who may share has
        /// mentioned somebody who cannot read the record, and whose role gives a share its
        /// effect.
        /// </summary>
        public static DeliveryWorld Usual(params string[] waiting)
        {
            var world = new DeliveryWorld(new DateTime(2026, 1, 15, 8, 0, 7, DateTimeKind.Utc));
            FakeDelivery delivery = world.Delivery;
            delivery.AddTable(TextWorld.Table, TextWorld.Field, "Account", "Description");
            delivery.AddRecord(TextWorld.Table, TextWorld.RecordId, RecordName);
            delivery.OtherTables.Add(DeliverySpecs.TeamsTable);
            delivery.People[Actor] = new DeliveryPerson(ActorName, false);
            delivery.Readers.Add(Actor);
            delivery.Sharers.Add(Actor);
            delivery.People[Recipient] = new DeliveryPerson("Dana Winter", false);
            delivery.Languages[Recipient] = 1033;
            delivery.WithRole.Add(Recipient);
            delivery.Queues.Add(new Guid(Queue));
            delivery.Addresses[Recipient] = "dana.winter@example.com";
            world.Settings(TextWorld.Table, TextWorld.Field, AllOn);

            if (waiting.Length == 0)
            {
                waiting = new[] { DeliverySpecs.Share, DeliverySpecs.InApp, DeliverySpecs.Teams };
            }

            world.MentionId = world.Mention(
                TextWorld.Table,
                TextWorld.RecordId,
                TextWorld.Field,
                Actor,
                Recipient,
                1,
                "f439fcb8-d937-5ea4-8c9e-6519ecb305a7",
                DeliverySpecs.Order.ToDictionary(
                    channel => channel,
                    channel => waiting.Contains(channel) ? "pending" : channel == DeliverySpecs.Share ? "none" : "notrequested")).Id;
            return world;
        }

        public static DateTime Time(string text)
        {
            return DateTime.Parse(text, CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal);
        }

        public FakePlatform Platform { get; }

        /// <summary>What the record shares with the recipient himself.</summary>
        public SortedSet<string> RecipientShare
        {
            get { return Delivery.Shared(TextWorld.Table, TextWorld.RecordId, Recipient); }
        }

        /// <summary>The row of the mention as it lies there now.</summary>
        public RowValues Row
        {
            get
            {
                EndOfWrite();
                return Platform.Row(MentionId).Values;
            }
        }

        public FakeDelivery Delivery { get; }

        public Guid MentionId { get; set; }

        /// <summary>Runs before every write of the mention, before the world looks at the row: somebody else may write it here.</summary>
        public Action<FakeRow> BeforeWrite { get; set; }

        /// <summary>Runs before every service call, after the world has taken its notes. For the test that needs one.</summary>
        public Action<string> BeforeCall { get; set; }

        public FakeRow Settings(string table, string field, string data)
        {
            return Platform.AddRow(
                RowKinds.Settings,
                TextKeys.Settings(table, field),
                FakePlatform.SystemUserId,
                new RowValues()
                    .Set(TextColumns.RecordTable, table)
                    .Set(TextColumns.SourceField, field)
                    .Set(TextColumns.Data, data)
                    .Set(TextColumns.Version, 1));
        }

        /// <summary>A mention as `mention.register` leaves it. Statuses are the names of the options.</summary>
        public FakeRow Mention(
            string table,
            string recordId,
            string field,
            Guid actor,
            Guid recipient,
            int episode,
            string eventId,
            IDictionary<string, string> statuses,
            bool genuine = true)
        {
            string person = recipient.ToString("D");
            var values = new RowValues()
                .Set(TextColumns.RecordTable, table)
                .Set(TextColumns.RecordId, recordId)
                .Set(TextColumns.SourceField, field)
                .Set(TextColumns.ActorUserId, actor.ToString("D"))
                .Set(TextColumns.RecipientUserId, person)
                .Set(TextColumns.Episode, episode)
                .Set(TextColumns.EpisodeOpen, true)
                .Set(TextColumns.EventId, eventId)
                .Set(TextColumns.DeliveryRequestedOn, Platform.Now)
                .Set(TextColumns.Data, "{\"texts\":{},\"delivery\":{}}");
            foreach (KeyValuePair<string, string> column in DeliverySpecs.StatusColumns)
            {
                values[column.Value] = Status(column.Key, statuses[column.Key]);
            }

            return Platform.AddRow(
                RowKinds.Mention,
                string.Join("|", "m", table, recordId, field, person, episode.ToString(CultureInfo.InvariantCulture)),
                genuine ? FakePlatform.SystemUserId : actor,
                values);
        }

        /// <summary>
        /// The administration sends `shares.revoke`, as the control or a script would. The
        /// calls of the request are none of the delivery's, so the world takes no notes.
        /// </summary>
        internal TextAnswer RevokeShares()
        {
            EndOfWrite();
            Action<string> watch = Platform.BeforeCall;
            Func<string, bool> fails = Platform.FailWhen;
            Platform.BeforeCall = null;
            Platform.FailWhen = null;
            try
            {
                return Send(TextWorld.Admin);
            }
            finally
            {
                Platform.BeforeCall = watch;
                Platform.FailWhen = fails;
            }
        }

        /// <summary>Sends `shares.revoke` in the name of this user, with whatever the platform is set to do.</summary>
        internal TextAnswer Send(Guid user)
        {
            Guid id = Ask(user);
            return new TextAnswer(id, Platform.Retrieve(user, id));
        }

        /// <summary>Creates the request and does not read the answer.</summary>
        public Guid Ask(Guid user)
        {
            if (!Platform.HasUser(user))
            {
                Platform.AddUser(user, admin: user == TextWorld.Admin);
            }

            Guid id = Guid.NewGuid();
            string key = TextKeys.Request(TextWorld.Id(id));
            Platform.Create(user, new RowValues()
                .Set(TextColumns.PrimaryId, id)
                .Set(TextColumns.Key, key)
                .Set(TextColumns.Name, key)
                .Set(TextColumns.Kind, RowKinds.Request)
                .Set(TextColumns.SchemaVersion, TextRules.SchemaVersion)
                .Set(TextColumns.RequestKind, RequestKinds.SharesRevoke));
            return id;
        }

        /// <summary>Somebody has written the row: it has another version now.</summary>
        public static void Written(FakeRow row)
        {
            row.Version = (long.Parse(row.Version, CultureInfo.InvariantCulture) + 1000).ToString(CultureInfo.InvariantCulture);
        }

        public static int Status(string channel, string name)
        {
            return StatusesOf(channel).Single(status => status.Key == name).Value;
        }

        public static string StatusName(string channel, int? value)
        {
            return StatusesOf(channel).Single(status => status.Value == value).Key;
        }

        public string StatusOf(string channel)
        {
            EndOfWrite();
            return StatusName(channel, Platform.Row(MentionId).Values.Number(ColumnOf(channel)));
        }

        /// <summary>
        /// Everything the step did, in order: its writes and its deeds, those that failed too.
        /// </summary>
        public List<string> Done()
        {
            EndOfWrite();
            return new List<string>(_done);
        }

        /// <summary>
        /// Which columns a write names cannot be seen in the row afterwards: one that names
        /// a status again leaves it as it was, and just that is a rule (contract §10.2). So
        /// the row is stripped of what the step may write right before it does, and gets
        /// back afterwards what the write has not named.
        /// </summary>
        private void Watch(string call)
        {
            EndOfWrite();
            if (call.StartsWith("rows.update mention", StringComparison.Ordinal))
            {
                if (BeforeWrite != null)
                {
                    BeforeWrite(Platform.Row(MentionId));
                }

                RowValues row = Platform.Row(MentionId).Values;
                _beforeWrite = row.Copy();
                _ifUnchanged = call.EndsWith(" if version", StringComparison.Ordinal);
                foreach (string column in Writable())
                {
                    row.Remove(column);
                }
            }

            if (BeforeCall != null)
            {
                BeforeCall(call);
            }
        }

        private void EndOfWrite()
        {
            if (_beforeWrite == null)
            {
                return;
            }

            RowValues row = Platform.Row(MentionId).Values;
            string data = row.Text(TextColumns.Data);
            var statuses = DeliverySpecs.StatusColumns
                .Where(column => row.Contains(column.Value))
                .Select(column => column.Key + "=" + StatusName(column.Key, row.Number(column.Value)))
                .ToList();
            _done.Add(statuses.Count == 0 && data == null ? FailedWrite : WriteLine(statuses, data, _ifUnchanged));
            foreach (string column in Writable())
            {
                if (!row.Contains(column))
                {
                    row[column] = _beforeWrite[column];
                }
            }

            foreach (string column in row.Names.Union(_beforeWrite.Names).Except(Writable()).ToList())
            {
                // Nothing else of the mention is the delivery's to change.
                if (!Equals(row[column], _beforeWrite[column]))
                {
                    _done.Add("write changed " + column);
                }
            }

            _beforeWrite = null;
        }

        private void Did(string line)
        {
            EndOfWrite();
            _done.Add(line);
        }

        private static IEnumerable<string> Writable()
        {
            return DeliverySpecs.StatusColumns.Select(column => column.Value).Concat(new[] { TextColumns.Data });
        }

        public static string WriteLine(IEnumerable<string> statuses, string data, bool ifUnchanged)
        {
            return (ifUnchanged ? "write if unchanged " : "write ") + string.Join(",", statuses) + (data == null ? string.Empty : " " + data);
        }

        public static string NotifyLine(string title, string body, string link, string actionText, int ttlSeconds)
        {
            return "notify " + string.Join(" | ", title, body, link, actionText, ttlSeconds.ToString(CultureInfo.InvariantCulture));
        }

        private static IReadOnlyList<KeyValuePair<string, int>> StatusesOf(string channel)
        {
            return channel == DeliverySpecs.Share ? ShareStatuses.All : ChannelStatuses.All;
        }

        private static string ColumnOf(string channel)
        {
            return DeliverySpecs.StatusColumns.Single(column => column.Key == channel).Value;
        }
    }
}
