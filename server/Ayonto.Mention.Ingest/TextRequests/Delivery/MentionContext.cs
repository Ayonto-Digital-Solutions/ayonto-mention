using System;
using System.Collections.Generic;
using System.Linq;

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
        private DeliveryPerson _actor;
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
            get { return DeliveryLinks.InApp(Settings.Text(AppId), _tableName, _recordId); }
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

        /// <summary>
        /// Whether whoever mentioned the recipient may still let others read the record. The
        /// share is given as SYSTEM, so everything the platform would ask of that person is
        /// asked here: to be there and active, to share the record, and to read it. Nobody
        /// hands on what he does not have.
        /// </summary>
        public bool AskWhetherActorShares()
        {
            _actor = _services.Delivery.FindPerson(Id(_actorId));
            if (_actor == null || _actor.Disabled)
            {
                return false;
            }

            DeliveryAccess access = AccessOf(Id(_actorId));
            return access.Read && access.Share;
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
            return DeliveryLinks.Absolute(_services.Delivery.WebApplication(), Settings.Text(AppId), _tableName, _recordId);
        }

        /// <summary>The texts of a channel as they go out.</summary>
        public IReadOnlyList<KeyValuePair<string, string>> TextsOf(string channel)
        {
            bool german = German();
            string table = DeliveryTexts.Label(_table.TableLabels, german, BaseLanguage, _tableName);
            if (_actor == null)
            {
                _actor = _services.Delivery.FindPerson(Id(_actorId));
            }

            var names = new DeliveryNames
            {
                Actor = _actor == null ? null : _actor.FullName,
                Record = RecipientReads() && !string.IsNullOrEmpty(_record.Name) ? _record.Name : table,
                Table = table,
                Field = DeliveryTexts.Label(_table.ColumnLabels, german, BaseLanguage, _field),
            };
            return DeliveryTexts.Of(channel, Settings.Text, german, names);
        }

        /// <summary>
        /// The column of the record's name, or null if no message may hold it. Then it is not
        /// even read, and the display name of the table stands in for it (contract §10.3).
        ///
        /// - Where the control sits on the primary name of the table, that is the text of the
        ///   field, and no message holds any of that.
        /// - Where column security protects it, reading the record is not reading the name,
        ///   and who may read it nobody can tell without rebuilding column security.
        /// </summary>
        private string NameColumn()
        {
            string name = _table.PrimaryNameColumn;
            bool isTheField = string.Equals(name, _field, StringComparison.Ordinal);
            bool isOpen = _table.SecuredColumns != null && !_table.SecuredColumns.Contains(name, StringComparer.Ordinal);
            return isTheField || !isOpen ? null : name;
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
