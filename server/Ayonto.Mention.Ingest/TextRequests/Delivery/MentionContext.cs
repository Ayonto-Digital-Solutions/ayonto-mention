using System;
using System.Collections.Generic;
using Ayonto.Mention.Ingest.Json;

namespace Ayonto.Mention.Ingest.TextRequests
{
    /// <summary>
    /// What a delivery knows about its mention: the settings as they are now, table,
    /// record and people, and whether the recipient can read the record. What a channel
    /// needs beyond the checks is asked when the first one needs it.
    /// </summary>
    internal sealed class MentionContext
    {
        private const string OrganizationOwnership = "OrganizationOwned";
        private const string MentionsEnabled = "mentions.enabled";
        private const string AppId = "mentions.appId";

        private readonly TextServices _services;
        private readonly string _tableName;
        private readonly string _field;
        private readonly string _recordId;
        private readonly string _actorId;
        private readonly string _recipientId;

        private DeliveryTable _table;
        private DeliveryRecord _record;
        private JsonValue _settingTexts;
        private bool? _mayRead;
        private bool? _german;
        private int? _baseLanguage;
        private bool _baseLanguageAsked;

        public MentionContext(TextServices services, TextRow mention)
        {
            _services = services;
            _tableName = mention.Values.Text(TextColumns.RecordTable);
            _field = mention.Values.Text(TextColumns.SourceField);
            _recordId = mention.Values.Text(TextColumns.RecordId);
            _actorId = mention.Values.Text(TextColumns.ActorUserId);
            _recipientId = mention.Values.Text(TextColumns.RecipientUserId);
            EventId = mention.Values.Text(TextColumns.EventId);
        }

        public string EventId { get; }

        /// <summary>The settings of the column at the moment of the delivery, not of the registration.</summary>
        public ColumnSettings Settings { get; private set; }

        public Guid RecipientId
        {
            get { return Id(_recipientId); }
        }

        public string ActionText
        {
            get { return DeliveryTexts.ActionText(German()); }
        }

        public string InAppLink
        {
            get { return DeliveryLinks.InApp(Setting(AppId), _tableName, _recordId); }
        }

        /// <summary>
        /// What holds for all channels, in the order of the contract: the first thing that
        /// is not so names the code. Null: the channels may go on.
        /// </summary>
        public string WhyNothingGoesOut()
        {
            var rows = new ServiceRows(_services);
            TextRow stored = rows.Genuine(rows.Find(TextKeys.Settings(_tableName, _field), TextColumns.Data));
            Settings = stored == null
                ? ColumnSettings.Defaults()
                : ColumnSettings.FromStored(stored.Values.Text(TextColumns.Data));
            if (!Settings.Enabled || !Settings.Flag(MentionsEnabled))
            {
                return DeliverySpecs.MentionsDisabled;
            }

            _table = _services.Delivery.FindTable(_tableName, _field);
            _record = _table == null ? null : _services.Delivery.FindRecord(_table, Id(_recordId), NameColumn());
            if (_record == null)
            {
                return DeliverySpecs.RecordGone;
            }

            DeliveryPerson recipient = _services.Delivery.FindPerson(RecipientId);
            return recipient == null || recipient.Disabled ? DeliverySpecs.RecipientInvalid : null;
        }

        /// <summary>Whether the recipient can read the record. The texts go by the answer from here on.</summary>
        public bool AskWhetherRecipientReads()
        {
            // Until there is an answer it is no: a question that fails gives nothing away.
            _mayRead = false;
            _mayRead = AccessOf(RecipientId).Read;
            return _mayRead.Value;
        }

        /// <summary>Whether whoever mentioned the recipient may share the record.</summary>
        public bool AskWhetherActorShares()
        {
            return AccessOf(Id(_actorId)).Share;
        }

        public OwnShare AskForOwnShare()
        {
            return _services.Delivery.ShareWith(RecipientId, _table, Id(_recordId));
        }

        public void GrantRead()
        {
            _services.Delivery.GrantRead(RecipientId, _table, Id(_recordId));
        }

        public void Revoke()
        {
            _services.Delivery.Revoke(RecipientId, _table, Id(_recordId));
        }

        /// <summary>The link of an e-mail and of Teams. Fails if nobody knows the address of the environment.</summary>
        public string AbsoluteLink()
        {
            return DeliveryLinks.Absolute(_services.Delivery.WebApplication(), Setting(AppId), _tableName, _recordId);
        }

        /// <summary>The texts of a channel as they go out.</summary>
        public IReadOnlyList<KeyValuePair<string, string>> TextsOf(string channel)
        {
            bool german = German();
            string table = DeliveryTexts.Label(_table.TableLabels, german, BaseLanguage, _tableName);
            DeliveryPerson actor = _services.Delivery.FindPerson(Id(_actorId));
            var names = new DeliveryNames
            {
                Actor = actor == null ? null : actor.FullName,
                Record = RecipientReads() && !string.IsNullOrEmpty(_record.Name) ? _record.Name : table,
                Table = table,
                Field = DeliveryTexts.Label(_table.ColumnLabels, german, BaseLanguage, _field),
            };
            return DeliveryTexts.Of(channel, Setting, german, names);
        }

        /// <summary>
        /// Where the control sits on the primary name of the table, the name of the record is
        /// the text of the field. No message holds any of that (contract §10.3), so it is not
        /// even read; the display name of the table stands in for it.
        /// </summary>
        private string NameColumn()
        {
            return string.Equals(_table.PrimaryNameColumn, _field, StringComparison.Ordinal)
                ? null
                : _table.PrimaryNameColumn;
        }

        /// <summary>For the name of the record: only a clear yes counts.</summary>
        private bool RecipientReads()
        {
            if (!_mayRead.HasValue)
            {
                bool reads;
                Attempt.At(AskWhetherRecipientReads, out reads);
            }

            return _mayRead == true;
        }

        /// <summary>
        /// In a table of the organization no row has an owner, and nothing of it can be
        /// shared: there the privilege decides, as it does everywhere else (contract §6.5).
        /// </summary>
        private DeliveryAccess AccessOf(Guid userId)
        {
            if (string.Equals(_table.Ownership, OrganizationOwnership, StringComparison.Ordinal))
            {
                return new DeliveryAccess(
                    !string.IsNullOrEmpty(_table.ReadPrivilege)
                        && _services.Rights.HasPrivilege(userId, _table.ReadPrivilege),
                    false);
            }

            return _services.Delivery.AccessOf(userId, _table, Id(_recordId));
        }

        /// <summary>The language of the recipient. If nobody can tell it, the texts are English.</summary>
        private bool German()
        {
            if (!_german.HasValue)
            {
                int? language;
                Attempt.At(() => _services.Delivery.LanguageOf(RecipientId), out language);
                _german = DeliveryTexts.IsGerman(language);
            }

            return _german.Value;
        }

        /// <summary>If nobody can tell it, the logical name stands in, and the message goes out.</summary>
        private int? BaseLanguage()
        {
            if (!_baseLanguageAsked)
            {
                _baseLanguageAsked = true;
                Attempt.At(_services.Delivery.BaseLanguage, out _baseLanguage);
            }

            return _baseLanguage;
        }

        /// <summary>A text of the settings. Empty: not set.</summary>
        private string Setting(string path)
        {
            if (_settingTexts == null)
            {
                string problem;
                if (!JsonReader.TryRead(Settings.ToStoredText(), out _settingTexts, out problem))
                {
                    throw new InvalidOperationException("the settings cannot be read back");
                }
            }

            JsonValue value = _settingTexts;
            foreach (string part in path.Split('.'))
            {
                value = value == null ? null : value.Member(part);
            }

            string text;
            return value != null && value.TryReadString(out text) ? text : string.Empty;
        }

        private static Guid Id(string text)
        {
            Guid id;
            if (!TextKeys.TryReadId(text, out id))
            {
                throw new InvalidOperationException("a mention with an id that is none");
            }

            return id;
        }
    }
}
