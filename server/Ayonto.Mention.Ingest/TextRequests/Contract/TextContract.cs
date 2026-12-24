using System;
using System.Collections.Generic;

namespace Ayonto.Mention.Ingest.TextRequests
{
    // The values of the data contract, as constants.
    //
    // The contract is docs/v2-data-contract.de.md; its machine-readable half is
    // powerplatform/contract/ayonto_text.contract.json. The plug-in reads no file at
    // run time, so every name, number, code and order it needs is written down here,
    // and TextContractTests reads the JSON file and fails on each single value that
    // differs. Change the contract first, then this file; never the other way round.

    /// <summary>The columns of the tool table.</summary>
    public static class TextColumns
    {
        public const string Table = "ayonto_text";
        public const string TableSchemaName = "ayonto_Text";
        public const string PrimaryId = "ayonto_textid";
        public const string AlternateKey = "ayonto_text_ak_key";
        public const string KeyAlphabet = "abcdefghijklmnopqrstuvwxyz0123456789_-|";

        public const string TextId = "ayonto_textid";
        public const string Name = "ayonto_name";
        public const string Kind = "ayonto_kind";
        public const string Key = "ayonto_key";
        public const string SchemaVersion = "ayonto_schemaversion";
        public const string RecordTable = "ayonto_recordtable";
        public const string RecordId = "ayonto_recordid";
        public const string SourceField = "ayonto_sourcefield";
        public const string DraftId = "ayonto_draftid";
        public const string ActorUserId = "ayonto_actoruserid";
        public const string RecipientUserId = "ayonto_recipientuserid";
        public const string EventId = "ayonto_eventid";
        public const string Episode = "ayonto_episode";
        public const string EpisodeOpen = "ayonto_episodeopen";
        public const string Markdown = "ayonto_markdown";
        public const string PlainHash = "ayonto_plainhash";
        public const string Version = "ayonto_version";
        public const string Sequence = "ayonto_sequence";
        public const string RulesVersion = "ayonto_rulesversion";
        public const string Data = "ayonto_data";
        public const string Content = "ayonto_content";
        public const string ContentHash = "ayonto_contenthash";
        public const string Size = "ayonto_size";
        public const string ExpiresOn = "ayonto_expireson";
        public const string SavedOn = "ayonto_savedon";
        public const string StaleSince = "ayonto_stalesince";
        public const string RequestKind = "ayonto_requestkind";
        public const string RequestStatus = "ayonto_requeststatus";
        public const string ErrorCode = "ayonto_errorcode";
        public const string Result = "ayonto_result";
        public const string InAppStatus = "ayonto_inappstatus";
        public const string EmailStatus = "ayonto_emailstatus";
        public const string TeamsStatus = "ayonto_teamsstatus";
        public const string ShareStatus = "ayonto_sharestatus";
        public const string DeliveryRequestedOn = "ayonto_deliveryrequestedon";

        /// <summary>The system column that names the owner of a row.</summary>
        public const string Owner = "ownerid";

        public static readonly IReadOnlyList<ColumnSpec> All = new[]
        {
            new ColumnSpec(TextId, ColumnType.PrimaryKey, true, null, null, null, null),
            new ColumnSpec(Name, ColumnType.Text, true, 400, null, null, null),
            new ColumnSpec(Kind, ColumnType.Choice, true, null, null, null, "ayonto_kind"),
            new ColumnSpec(Key, ColumnType.Text, true, 400, null, null, null),
            new ColumnSpec(SchemaVersion, ColumnType.Integer, true, null, 1, 1000, null),
            new ColumnSpec(RecordTable, ColumnType.Text, false, 128, null, null, null),
            new ColumnSpec(RecordId, ColumnType.Text, false, 36, null, null, null),
            new ColumnSpec(SourceField, ColumnType.Text, false, 128, null, null, null),
            new ColumnSpec(DraftId, ColumnType.Text, false, 36, null, null, null),
            new ColumnSpec(ActorUserId, ColumnType.Text, false, 36, null, null, null),
            new ColumnSpec(RecipientUserId, ColumnType.Text, false, 36, null, null, null),
            new ColumnSpec(EventId, ColumnType.Text, false, 36, null, null, null),
            new ColumnSpec(Episode, ColumnType.Integer, false, null, 1, 2147483647, null),
            new ColumnSpec(EpisodeOpen, ColumnType.Boolean, false, null, null, null, null),
            new ColumnSpec(Markdown, ColumnType.Memo, false, 1048576, null, null, null),
            new ColumnSpec(PlainHash, ColumnType.Text, false, 64, null, null, null),
            new ColumnSpec(Version, ColumnType.Integer, false, null, 1, 2147483647, null),
            new ColumnSpec(Sequence, ColumnType.Integer, false, null, 1, 2147483647, null),
            new ColumnSpec(RulesVersion, ColumnType.Integer, false, null, 1, 1000, null),
            new ColumnSpec(Data, ColumnType.Memo, false, 1048576, null, null, null),
            new ColumnSpec(Content, ColumnType.Memo, false, 1048576, null, null, null),
            new ColumnSpec(ContentHash, ColumnType.Text, false, 64, null, null, null),
            new ColumnSpec(Size, ColumnType.Integer, false, null, 0, 2147483647, null),
            new ColumnSpec(ExpiresOn, ColumnType.DateTime, false, null, null, null, null),
            new ColumnSpec(SavedOn, ColumnType.DateTime, false, null, null, null, null),
            new ColumnSpec(StaleSince, ColumnType.DateTime, false, null, null, null, null),
            new ColumnSpec(RequestKind, ColumnType.Choice, false, null, null, null, "ayonto_requestkind"),
            new ColumnSpec(RequestStatus, ColumnType.Choice, false, null, null, null, "ayonto_requeststatus"),
            new ColumnSpec(ErrorCode, ColumnType.Text, false, 64, null, null, null),
            new ColumnSpec(Result, ColumnType.Memo, false, 1048576, null, null, null),
            new ColumnSpec(InAppStatus, ColumnType.Choice, false, null, null, null, "ayonto_channelstatus"),
            new ColumnSpec(EmailStatus, ColumnType.Choice, false, null, null, null, "ayonto_channelstatus"),
            new ColumnSpec(TeamsStatus, ColumnType.Choice, false, null, null, null, "ayonto_channelstatus"),
            new ColumnSpec(ShareStatus, ColumnType.Choice, false, null, null, null, "ayonto_sharestatus"),
            new ColumnSpec(DeliveryRequestedOn, ColumnType.DateTime, false, null, null, null, null),
        };
    }

    /// <summary>The values of ayonto_kind: what a row holds.</summary>
    public static class RowKinds
    {
        public const string Choice = "ayonto_kind";
        public const int Settings = 141440001;
        public const int Fieldstate = 141440002;
        public const int Draft = 141440003;
        public const int Mention = 141440004;
        public const int Image = 141440005;
        public const int Request = 141440006;
        public const int Maintenance = 141440007;
        public const int Usage = 141440008;

        public static readonly IReadOnlyList<KeyValuePair<string, int>> All = new[]
        {
            new KeyValuePair<string, int>("settings", Settings),
            new KeyValuePair<string, int>("fieldstate", Fieldstate),
            new KeyValuePair<string, int>("draft", Draft),
            new KeyValuePair<string, int>("mention", Mention),
            new KeyValuePair<string, int>("image", Image),
            new KeyValuePair<string, int>("request", Request),
            new KeyValuePair<string, int>("maintenance", Maintenance),
            new KeyValuePair<string, int>("usage", Usage),
        };
    }

    /// <summary>The values of ayonto_requestkind: what a request asks for.</summary>
    public static class RequestKinds
    {
        public const string Choice = "ayonto_requestkind";
        public const int SettingsRead = 141440001;
        public const int FieldRead = 141440002;
        public const int DraftSave = 141440003;
        public const int DraftCommit = 141440004;
        public const int DraftBind = 141440005;
        public const int MentionRegister = 141440006;
        public const int MentionList = 141440007;
        public const int ImageUpload = 141440008;
        public const int ImageRead = 141440009;
        public const int SettingsSave = 141440010;
        public const int CleanupRun = 141440011;
        public const int SharesRevoke = 141440013;

        /// <summary>The value no request kind will ever have. The shared scenarios send it as an unknown one.</summary>
        public const int NeverAssigned = 141440012;

        public static readonly IReadOnlyList<KeyValuePair<string, int>> All = new[]
        {
            new KeyValuePair<string, int>("settings.read", SettingsRead),
            new KeyValuePair<string, int>("field.read", FieldRead),
            new KeyValuePair<string, int>("draft.save", DraftSave),
            new KeyValuePair<string, int>("draft.commit", DraftCommit),
            new KeyValuePair<string, int>("draft.bind", DraftBind),
            new KeyValuePair<string, int>("mention.register", MentionRegister),
            new KeyValuePair<string, int>("mention.list", MentionList),
            new KeyValuePair<string, int>("image.upload", ImageUpload),
            new KeyValuePair<string, int>("image.read", ImageRead),
            new KeyValuePair<string, int>("settings.save", SettingsSave),
            new KeyValuePair<string, int>("cleanup.run", CleanupRun),
            new KeyValuePair<string, int>("shares.revoke", SharesRevoke),
        };
    }

    /// <summary>The values of ayonto_requeststatus: how a request ended.</summary>
    public static class RequestStatuses
    {
        public const string Choice = "ayonto_requeststatus";
        public const int Pending = 141440001;
        public const int Done = 141440002;
        public const int Rejected = 141440003;

        public static readonly IReadOnlyList<KeyValuePair<string, int>> All = new[]
        {
            new KeyValuePair<string, int>("pending", Pending),
            new KeyValuePair<string, int>("done", Done),
            new KeyValuePair<string, int>("rejected", Rejected),
        };
    }

    /// <summary>The values of the three channel status columns of a mention (contract §4.4).</summary>
    public static class ChannelStatuses
    {
        public const string Choice = "ayonto_channelstatus";
        public const int Notrequested = 141440001;
        public const int Pending = 141440002;
        public const int Delivered = 141440003;
        public const int Failed = 141440004;
        public const int Skipped = 141440005;
        public const int Sending = 141440006;

        public static readonly IReadOnlyList<KeyValuePair<string, int>> All = new[]
        {
            new KeyValuePair<string, int>("notrequested", Notrequested),
            new KeyValuePair<string, int>("pending", Pending),
            new KeyValuePair<string, int>("delivered", Delivered),
            new KeyValuePair<string, int>("failed", Failed),
            new KeyValuePair<string, int>("skipped", Skipped),
            new KeyValuePair<string, int>("sending", Sending),
        };
    }

    /// <summary>The values of ayonto_sharestatus: what became of the share of a mention (contract §4.5).</summary>
    public static class ShareStatuses
    {
        public const string Choice = "ayonto_sharestatus";
        public const int None = 141440001;
        public const int Pending = 141440002;
        public const int Existing = 141440003;
        public const int Granted = 141440004;
        public const int Revoked = 141440005;
        public const int Denied = 141440006;
        public const int Failed = 141440007;

        public static readonly IReadOnlyList<KeyValuePair<string, int>> All = new[]
        {
            new KeyValuePair<string, int>("none", None),
            new KeyValuePair<string, int>("pending", Pending),
            new KeyValuePair<string, int>("existing", Existing),
            new KeyValuePair<string, int>("granted", Granted),
            new KeyValuePair<string, int>("revoked", Revoked),
            new KeyValuePair<string, int>("denied", Denied),
            new KeyValuePair<string, int>("failed", Failed),
        };
    }

    /// <summary>The fixed limits (contract §9.1).</summary>
    public static class TextLimits
    {
        public const int MarkdownMaxLength = 10000;
        public const int JsonMaxLength = 1048576;
        public const int DraftDataMaxLength = 65536;
        public const int ImageMaxBytes = 737280;
        public const int KeyMaxLength = 400;
        public const int DirectoryMaxEntries = 200;
        public const int MentionListMaxEntries = 200;
        public const int OpenRequestsPerUser = 50;
        public const int UnboundDraftsPerUser = 20;
        public const int UnboundImagesPerUser = 40;
        public const int DailyBytesPerUser = 67108864;
        public const int UsageRowTtlHours = 48;
        public const int RequestTtlMinutes = 10;
        public const int CallTimeoutSeconds = 30;
        public const int CreateAttempts = 2;
        public const int RetrieveAttempts = 2;
        public const int DraftTtlHours = 24;
        public const int UnboundImageTtlHours = 24;
        public const int AdoptionGraceSeconds = 120;
        public const int StaleVersionDays = 7;
        public const int MetadataCacheMinutes = 5;
        public const int CleanupRowsPerCall = 200;
        public const int CleanupScanRowsPerCall = 5000;
        public const int CleanupIntervalMinutes = 60;
        public const int CleanupDueHours = 24;
        public const int CleanupCallsInARow = 5;
        public const int CleanupCallGapSeconds = 10;
        public const int CleanupOverdueDays = 7;
        public const int AdoptionCandidates = 10;
        public const int SettingsMaxLength = 1000000;
        public const int TemplatesMaxEntries = 50;
        public const int AllowedHostsMaxEntries = 50;
        public const int AllowedHostMaxLength = 253;
        public const int RetryLaterSeconds = 60;
        public const int OpenMentionsSeen = 200;
        public const int UnlistedMentionHours = 24;
        public const int PendingDeliveryHours = 24;
        public const int EmailConfirmationHours = 72;
        public const int SharesPerCall = 50;
        public const int InAppTitleMaxLength = 256;
        public const int InAppBodyMaxLength = 500;
        public const int EmailSubjectMaxLength = 200;
        public const int TeamsTitleMaxLength = 200;
        public const int TeamsBodyMaxLength = 4000;

        public static readonly IReadOnlyList<KeyValuePair<string, int>> All = new[]
        {
            new KeyValuePair<string, int>("markdownMaxLength", MarkdownMaxLength),
            new KeyValuePair<string, int>("jsonMaxLength", JsonMaxLength),
            new KeyValuePair<string, int>("draftDataMaxLength", DraftDataMaxLength),
            new KeyValuePair<string, int>("imageMaxBytes", ImageMaxBytes),
            new KeyValuePair<string, int>("keyMaxLength", KeyMaxLength),
            new KeyValuePair<string, int>("directoryMaxEntries", DirectoryMaxEntries),
            new KeyValuePair<string, int>("mentionListMaxEntries", MentionListMaxEntries),
            new KeyValuePair<string, int>("openRequestsPerUser", OpenRequestsPerUser),
            new KeyValuePair<string, int>("unboundDraftsPerUser", UnboundDraftsPerUser),
            new KeyValuePair<string, int>("unboundImagesPerUser", UnboundImagesPerUser),
            new KeyValuePair<string, int>("dailyBytesPerUser", DailyBytesPerUser),
            new KeyValuePair<string, int>("usageRowTtlHours", UsageRowTtlHours),
            new KeyValuePair<string, int>("requestTtlMinutes", RequestTtlMinutes),
            new KeyValuePair<string, int>("callTimeoutSeconds", CallTimeoutSeconds),
            new KeyValuePair<string, int>("createAttempts", CreateAttempts),
            new KeyValuePair<string, int>("retrieveAttempts", RetrieveAttempts),
            new KeyValuePair<string, int>("draftTtlHours", DraftTtlHours),
            new KeyValuePair<string, int>("unboundImageTtlHours", UnboundImageTtlHours),
            new KeyValuePair<string, int>("adoptionGraceSeconds", AdoptionGraceSeconds),
            new KeyValuePair<string, int>("staleVersionDays", StaleVersionDays),
            new KeyValuePair<string, int>("metadataCacheMinutes", MetadataCacheMinutes),
            new KeyValuePair<string, int>("cleanupRowsPerCall", CleanupRowsPerCall),
            new KeyValuePair<string, int>("cleanupScanRowsPerCall", CleanupScanRowsPerCall),
            new KeyValuePair<string, int>("cleanupIntervalMinutes", CleanupIntervalMinutes),
            new KeyValuePair<string, int>("cleanupDueHours", CleanupDueHours),
            new KeyValuePair<string, int>("cleanupCallsInARow", CleanupCallsInARow),
            new KeyValuePair<string, int>("cleanupCallGapSeconds", CleanupCallGapSeconds),
            new KeyValuePair<string, int>("cleanupOverdueDays", CleanupOverdueDays),
            new KeyValuePair<string, int>("adoptionCandidates", AdoptionCandidates),
            new KeyValuePair<string, int>("settingsMaxLength", SettingsMaxLength),
            new KeyValuePair<string, int>("templatesMaxEntries", TemplatesMaxEntries),
            new KeyValuePair<string, int>("allowedHostsMaxEntries", AllowedHostsMaxEntries),
            new KeyValuePair<string, int>("allowedHostMaxLength", AllowedHostMaxLength),
            new KeyValuePair<string, int>("retryLaterSeconds", RetryLaterSeconds),
            new KeyValuePair<string, int>("openMentionsSeen", OpenMentionsSeen),
            new KeyValuePair<string, int>("unlistedMentionHours", UnlistedMentionHours),
            new KeyValuePair<string, int>("pendingDeliveryHours", PendingDeliveryHours),
            new KeyValuePair<string, int>("emailConfirmationHours", EmailConfirmationHours),
            new KeyValuePair<string, int>("sharesPerCall", SharesPerCall),
            new KeyValuePair<string, int>("inAppTitleMaxLength", InAppTitleMaxLength),
            new KeyValuePair<string, int>("inAppBodyMaxLength", InAppBodyMaxLength),
            new KeyValuePair<string, int>("emailSubjectMaxLength", EmailSubjectMaxLength),
            new KeyValuePair<string, int>("teamsTitleMaxLength", TeamsTitleMaxLength),
            new KeyValuePair<string, int>("teamsBodyMaxLength", TeamsBodyMaxLength),
        };
    }

    /// <summary>The codes of the protocol and their fixed English sentences (contract §6.12).</summary>
    public static class TextErrors
    {
        public const string ExceptionFormat = "AYONTO_TEXT|{code}|{detail}";
        public const string CodePattern = "AYONTO_TEXT\\|([A-Z][A-Z0-9_]*)\\|";

        public const string KeyIndexInactive = "KEY_INDEX_INACTIVE";
        public const string ProtocolCaller = "PROTOCOL_CALLER";
        public const string ProtocolVersion = "PROTOCOL_VERSION";
        public const string ProtocolKind = "PROTOCOL_KIND";
        public const string ProtocolFields = "PROTOCOL_FIELDS";
        public const string ProtocolOwner = "PROTOCOL_OWNER";
        public const string ProtocolWrite = "PROTOCOL_WRITE";
        public const string ProtocolDelete = "PROTOCOL_DELETE";
        public const string ProtocolRestore = "PROTOCOL_RESTORE";
        public const string LimitRequests = "LIMIT_REQUESTS";
        public const string ConcurrentUpdate = "CONCURRENT_UPDATE";
        public const string Internal = "INTERNAL";
        public const string NotAvailable = "NOT_AVAILABLE";
        public const string ColumnNotEnabled = "COLUMN_NOT_ENABLED";
        public const string ColumnNotSupported = "COLUMN_NOT_SUPPORTED";
        public const string HostNotReadable = "HOST_NOT_READABLE";
        public const string HostNotWritable = "HOST_NOT_WRITABLE";
        public const string HostCreateDenied = "HOST_CREATE_DENIED";
        public const string MarkdownTooLong = "MARKDOWN_TOO_LONG";
        public const string NameConflict = "NAME_CONFLICT";
        public const string DraftOutdated = "DRAFT_OUTDATED";
        public const string LimitDrafts = "LIMIT_DRAFTS";
        public const string LimitDailyBytes = "LIMIT_DAILY_BYTES";
        public const string DraftNotFound = "DRAFT_NOT_FOUND";
        public const string HashMismatch = "HASH_MISMATCH";
        public const string CommitDenied = "COMMIT_DENIED";
        public const string VersionConflict = "VERSION_CONFLICT";
        public const string BindDenied = "BIND_DENIED";
        public const string MentionsDisabled = "MENTIONS_DISABLED";
        public const string RecipientInvalid = "RECIPIENT_INVALID";
        public const string LimitInitiatorHour = "LIMIT_INITIATOR_HOUR";
        public const string LimitCooldown = "LIMIT_COOLDOWN";
        public const string LimitRecipientsField = "LIMIT_RECIPIENTS_FIELD";
        public const string ImagesDisabled = "IMAGES_DISABLED";
        public const string ImageInvalid = "IMAGE_INVALID";
        public const string ImageTypeNotAllowed = "IMAGE_TYPE_NOT_ALLOWED";
        public const string ImageTooLarge = "IMAGE_TOO_LARGE";
        public const string LimitImages = "LIMIT_IMAGES";
        public const string LimitDraftImages = "LIMIT_DRAFT_IMAGES";
        public const string ImageNotFound = "IMAGE_NOT_FOUND";
        public const string AdminRequired = "ADMIN_REQUIRED";
        public const string SettingsInvalid = "SETTINGS_INVALID";

        public static readonly IReadOnlyList<ErrorSpec> Guard = new[]
        {
            new ErrorSpec(KeyIndexInactive, "The index of the alternate key is not active. Nothing is accepted until it is."),
            new ErrorSpec(ProtocolCaller, "The row is created on behalf of another user, or from within other logic."),
            new ErrorSpec(ProtocolVersion, "The schema version of the row is not supported."),
            new ErrorSpec(ProtocolKind, "A client tried to create a row that is not a request, or the request kind is unknown."),
            new ErrorSpec(ProtocolFields, "A required column is missing, a column a client may not set is set, or a value has the wrong form."),
            new ErrorSpec(ProtocolOwner, "The request row is meant for another owner than the caller."),
            new ErrorSpec(ProtocolWrite, "A client tried to change a row."),
            new ErrorSpec(ProtocolDelete, "A client tried to delete a row that is neither its own request nor dead."),
            new ErrorSpec(ProtocolRestore, "Somebody tried to restore a deleted row."),
            new ErrorSpec(LimitRequests, "The caller has too many request rows that are not expired."),
            new ErrorSpec(ConcurrentUpdate, "Another request changed or created the same service row at the same time. Everything the request did is rolled back."),
            new ErrorSpec(Internal, "Unexpected error. Everything the request did is rolled back."),
        };

        public static readonly IReadOnlyList<ErrorSpec> Rejection = new[]
        {
            new ErrorSpec(NotAvailable, "The installed version does not answer this request kind yet."),
            new ErrorSpec(ColumnNotEnabled, "The host column is not enabled for the tool."),
            new ErrorSpec(ColumnNotSupported, "The host table or column does not exist, is not a plain text column of a standard table, or is protected by column security."),
            new ErrorSpec(HostNotReadable, "The host record does not exist or the caller cannot read it."),
            new ErrorSpec(HostNotWritable, "The caller cannot change the host record."),
            new ErrorSpec(HostCreateDenied, "The caller may not create rows in the host table."),
            new ErrorSpec(MarkdownTooLong, "The Markdown, or the plain text in the host column, is longer than allowed."),
            new ErrorSpec(NameConflict, "The directory names two different people with the same name."),
            new ErrorSpec(DraftOutdated, "A save with the same or a higher sequence number is stored already, or the stored draft is not the save the request names."),
            new ErrorSpec(LimitDrafts, "The caller has too many drafts for records that are not saved yet."),
            new ErrorSpec(LimitDailyBytes, "The caller stored as much today as one user may store in a day."),
            new ErrorSpec(DraftNotFound, "The caller has no draft for this field."),
            new ErrorSpec(HashMismatch, "The saved plain text does not belong to the draft."),
            new ErrorSpec(CommitDenied, "The adoption rule lets the caller's draft not become the valid version."),
            new ErrorSpec(VersionConflict, "Somebody else changed the formatting of the same text, or the settings, in the meantime."),
            new ErrorSpec(BindDenied, "The adoption rule does not let the caller attach a draft to this record."),
            new ErrorSpec(MentionsDisabled, "Mentions are switched off for the host column."),
            new ErrorSpec(RecipientInvalid, "The recipient does not exist, is disabled, is not readable for the caller, is no person's account or is the caller."),
            new ErrorSpec(LimitInitiatorHour, "The caller registered too many mentions in the current full hour (UTC)."),
            new ErrorSpec(LimitCooldown, "The recipient was mentioned on this record too recently."),
            new ErrorSpec(LimitRecipientsField, "The field has too many open mentions."),
            new ErrorSpec(ImagesDisabled, "Images are switched off for the host column."),
            new ErrorSpec(ImageInvalid, "The content is empty or not valid base64."),
            new ErrorSpec(ImageTypeNotAllowed, "The file is not a PNG, JPEG, GIF or WebP image."),
            new ErrorSpec(ImageTooLarge, "The file is larger than allowed."),
            new ErrorSpec(LimitImages, "The field has too many images."),
            new ErrorSpec(LimitDraftImages, "The caller has too many images for records that are not saved yet."),
            new ErrorSpec(ImageNotFound, "There is no such image for this field, or it is not the caller's."),
            new ErrorSpec(AdminRequired, "The request needs the administration role."),
            new ErrorSpec(SettingsInvalid, "The settings do not match the contract."),
        };

        /// <summary>The order in which the guard looks for a violation.</summary>
        public static readonly IReadOnlyList<string> GuardOrder = new[]
        {
            KeyIndexInactive,
            ProtocolCaller,
            ProtocolVersion,
            ProtocolKind,
            ProtocolFields,
            ProtocolOwner,
            LimitRequests,
        };
    }

    /// <summary>What each request kind takes, checks and returns (contract §6.7, §6.8).</summary>
    public static class RequestKindSpecs
    {
        public static readonly IReadOnlyList<RequestKindSpec> All = new[]
        {
            new RequestKindSpec(
                "settings.read",
                RequestKinds.SettingsRead,
                "M1",
                "computed",
                false,
                new[]
                {
                    new InputSpec(TextColumns.RecordTable, "required"),
                    new InputSpec(TextColumns.SourceField, "required"),
                },
                new CheckStep[0],
                new string[0],
                new[] { "enabled", "version", "markdown", "mentions", "images", "templates", "limits", "cleanup", "admin", "settings" },
                new string[0]),
            new RequestKindSpec(
                "field.read",
                RequestKinds.FieldRead,
                "M1",
                "computed",
                false,
                new[]
                {
                    new InputSpec(TextColumns.RecordTable, "required"),
                    new InputSpec(TextColumns.RecordId, "required"),
                    new InputSpec(TextColumns.SourceField, "required"),
                },
                new[]
                {
                    new CheckStep("always", "E", TextErrors.ColumnNotEnabled),
                    new CheckStep("always", "U", TextErrors.ColumnNotSupported),
                    new CheckStep("always", "L", TextErrors.HostNotReadable),
                },
                new[] { "ayonto_markdown" },
                new[] { "state", "version", "rulesVersion", "storedHash", "actorUserId", "modifiedOn", "directory", "withheld", "draftSequence" },
                new[] { "COLUMN_NOT_ENABLED", "COLUMN_NOT_SUPPORTED", "HOST_NOT_READABLE" }),
            new RequestKindSpec(
                "draft.save",
                RequestKinds.DraftSave,
                "M1",
                "stored",
                false,
                new[]
                {
                    new InputSpec(TextColumns.RecordTable, "required"),
                    new InputSpec(TextColumns.RecordId, "oneOf"),
                    new InputSpec(TextColumns.DraftId, "oneOf"),
                    new InputSpec(TextColumns.SourceField, "required"),
                    new InputSpec(TextColumns.PlainHash, "required"),
                    new InputSpec(TextColumns.Sequence, "required"),
                    new InputSpec(TextColumns.RulesVersion, "required"),
                    new InputSpec(TextColumns.Version, "optional"),
                    new InputSpec(TextColumns.Markdown, "optional"),
                    new InputSpec(TextColumns.Data, "optional"),
                },
                new[]
                {
                    new CheckStep("always", "E", TextErrors.ColumnNotEnabled),
                    new CheckStep("always", "U", TextErrors.ColumnNotSupported),
                    new CheckStep("recordId", "L", TextErrors.HostNotReadable),
                    new CheckStep("recordId", "S", TextErrors.HostNotWritable),
                    new CheckStep("draftId", "A", TextErrors.HostCreateDenied),
                    new CheckStep("always", "lengthAllowed", TextErrors.MarkdownTooLong),
                    new CheckStep("always", "directoryUnambiguous", TextErrors.NameConflict),
                    new CheckStep("always", "sequenceNewer", TextErrors.DraftOutdated),
                    new CheckStep("draftId", "draftsWithinLimit", TextErrors.LimitDrafts),
                    new CheckStep("always", "dailyBytesWithinLimit", TextErrors.LimitDailyBytes),
                },
                new string[0],
                new[] { "matchesStored", "expiresOn", "sequence" },
                new[] { "COLUMN_NOT_ENABLED", "COLUMN_NOT_SUPPORTED", "HOST_NOT_READABLE", "HOST_NOT_WRITABLE", "HOST_CREATE_DENIED", "MARKDOWN_TOO_LONG", "NAME_CONFLICT", "DRAFT_OUTDATED", "LIMIT_DRAFTS", "LIMIT_DAILY_BYTES" }),
            new RequestKindSpec(
                "draft.commit",
                RequestKinds.DraftCommit,
                "M1",
                "stored",
                false,
                new[]
                {
                    new InputSpec(TextColumns.RecordTable, "required"),
                    new InputSpec(TextColumns.RecordId, "required"),
                    new InputSpec(TextColumns.SourceField, "required"),
                    new InputSpec(TextColumns.Version, "optional"),
                    new InputSpec(TextColumns.Sequence, "optional"),
                },
                new[]
                {
                    new CheckStep("always", "E", TextErrors.ColumnNotEnabled),
                    new CheckStep("always", "U", TextErrors.ColumnNotSupported),
                    new CheckStep("always", "L", TextErrors.HostNotReadable),
                    new CheckStep("always", "plainLengthAllowed", TextErrors.MarkdownTooLong),
                    new CheckStep("always", "draftExists", TextErrors.DraftNotFound),
                    new CheckStep("always", "sequenceExpected", TextErrors.DraftOutdated),
                    new CheckStep("always", "baseVersionSame", TextErrors.VersionConflict),
                    new CheckStep("always", "hashMatches", TextErrors.HashMismatch),
                    new CheckStep("always", "adoptionRight", TextErrors.CommitDenied),
                    new CheckStep("always", "versionCurrent", TextErrors.VersionConflict),
                },
                new string[0],
                new[] { "version" },
                new[] { "COLUMN_NOT_ENABLED", "COLUMN_NOT_SUPPORTED", "HOST_NOT_READABLE", "MARKDOWN_TOO_LONG", "DRAFT_NOT_FOUND", "DRAFT_OUTDATED", "VERSION_CONFLICT", "HASH_MISMATCH", "COMMIT_DENIED" }),
            new RequestKindSpec(
                "draft.bind",
                RequestKinds.DraftBind,
                "M1",
                "stored",
                false,
                new[]
                {
                    new InputSpec(TextColumns.RecordTable, "required"),
                    new InputSpec(TextColumns.RecordId, "required"),
                    new InputSpec(TextColumns.SourceField, "required"),
                    new InputSpec(TextColumns.DraftId, "required"),
                },
                new[]
                {
                    new CheckStep("always", "E", TextErrors.ColumnNotEnabled),
                    new CheckStep("always", "U", TextErrors.ColumnNotSupported),
                    new CheckStep("always", "L", TextErrors.HostNotReadable),
                    new CheckStep("always", "draftExists", TextErrors.DraftNotFound),
                    new CheckStep("always", "adoptionRight", TextErrors.BindDenied),
                },
                new string[0],
                new[] { "bound", "committed", "version", "images" },
                new[] { "COLUMN_NOT_ENABLED", "COLUMN_NOT_SUPPORTED", "HOST_NOT_READABLE", "DRAFT_NOT_FOUND", "BIND_DENIED" }),
            new RequestKindSpec(
                "mention.register",
                RequestKinds.MentionRegister,
                "M2",
                "stored",
                false,
                new[]
                {
                    new InputSpec(TextColumns.RecordTable, "required"),
                    new InputSpec(TextColumns.RecordId, "required"),
                    new InputSpec(TextColumns.SourceField, "required"),
                    new InputSpec(TextColumns.RecipientUserId, "required"),
                },
                new[]
                {
                    new CheckStep("always", "available", TextErrors.NotAvailable),
                    new CheckStep("always", "E", TextErrors.ColumnNotEnabled),
                    new CheckStep("always", "U", TextErrors.ColumnNotSupported),
                    new CheckStep("always", "L", TextErrors.HostNotReadable),
                    new CheckStep("always", "S", TextErrors.HostNotWritable),
                    new CheckStep("always", "mentionsEnabled", TextErrors.MentionsDisabled),
                    new CheckStep("always", "recipientValid", TextErrors.RecipientInvalid),
                    new CheckStep("always", "cooldownOver", TextErrors.LimitCooldown),
                    new CheckStep("always", "recipientsWithinLimit", TextErrors.LimitRecipientsField),
                    new CheckStep("always", "initiatorWithinLimit", TextErrors.LimitInitiatorHour),
                },
                new string[0],
                new[] { "eventId", "episode", "outcome" },
                new[] { "NOT_AVAILABLE", "COLUMN_NOT_ENABLED", "COLUMN_NOT_SUPPORTED", "HOST_NOT_READABLE", "HOST_NOT_WRITABLE", "MENTIONS_DISABLED", "RECIPIENT_INVALID", "LIMIT_COOLDOWN", "LIMIT_RECIPIENTS_FIELD", "LIMIT_INITIATOR_HOUR" }),
            new RequestKindSpec(
                "mention.list",
                RequestKinds.MentionList,
                "M3",
                "computed",
                false,
                new[]
                {
                    new InputSpec(TextColumns.RecordTable, "required"),
                    new InputSpec(TextColumns.RecordId, "required"),
                    new InputSpec(TextColumns.SourceField, "required"),
                },
                new[]
                {
                    new CheckStep("always", "available", TextErrors.NotAvailable),
                    new CheckStep("always", "E", TextErrors.ColumnNotEnabled),
                    new CheckStep("always", "U", TextErrors.ColumnNotSupported),
                    new CheckStep("always", "L", TextErrors.HostNotReadable),
                },
                new string[0],
                new[] { "mentions", "truncated" },
                new[] { "NOT_AVAILABLE", "COLUMN_NOT_ENABLED", "COLUMN_NOT_SUPPORTED", "HOST_NOT_READABLE" }),
            new RequestKindSpec(
                "image.upload",
                RequestKinds.ImageUpload,
                "M3",
                "stored",
                false,
                new[]
                {
                    new InputSpec(TextColumns.RecordTable, "required"),
                    new InputSpec(TextColumns.RecordId, "oneOf"),
                    new InputSpec(TextColumns.DraftId, "oneOf"),
                    new InputSpec(TextColumns.SourceField, "required"),
                    new InputSpec(TextColumns.Content, "required"),
                },
                new[]
                {
                    new CheckStep("always", "available", TextErrors.NotAvailable),
                    new CheckStep("always", "E", TextErrors.ColumnNotEnabled),
                    new CheckStep("always", "U", TextErrors.ColumnNotSupported),
                    new CheckStep("recordId", "L", TextErrors.HostNotReadable),
                    new CheckStep("recordId", "S", TextErrors.HostNotWritable),
                    new CheckStep("draftId", "A", TextErrors.HostCreateDenied),
                    new CheckStep("always", "imagesEnabled", TextErrors.ImagesDisabled),
                    new CheckStep("always", "imageValid", TextErrors.ImageInvalid),
                    new CheckStep("always", "imageTypeAllowed", TextErrors.ImageTypeNotAllowed),
                    new CheckStep("always", "imageSizeAllowed", TextErrors.ImageTooLarge),
                    new CheckStep("always", "imagesWithinLimit", TextErrors.LimitImages),
                    new CheckStep("draftId", "draftImagesWithinLimit", TextErrors.LimitDraftImages),
                    new CheckStep("always", "dailyBytesWithinLimit", TextErrors.LimitDailyBytes),
                },
                new string[0],
                new[] { "imageId", "size", "mimeType", "outcome" },
                new[] { "NOT_AVAILABLE", "COLUMN_NOT_ENABLED", "COLUMN_NOT_SUPPORTED", "HOST_NOT_READABLE", "HOST_NOT_WRITABLE", "HOST_CREATE_DENIED", "IMAGES_DISABLED", "IMAGE_INVALID", "IMAGE_TYPE_NOT_ALLOWED", "IMAGE_TOO_LARGE", "LIMIT_IMAGES", "LIMIT_DRAFT_IMAGES", "LIMIT_DAILY_BYTES" }),
            new RequestKindSpec(
                "image.read",
                RequestKinds.ImageRead,
                "M3",
                "computed",
                false,
                new[]
                {
                    new InputSpec(TextColumns.RecordTable, "required"),
                    new InputSpec(TextColumns.RecordId, "oneOf"),
                    new InputSpec(TextColumns.DraftId, "oneOf"),
                    new InputSpec(TextColumns.SourceField, "required"),
                    new InputSpec(TextColumns.ContentHash, "required"),
                },
                new[]
                {
                    new CheckStep("always", "available", TextErrors.NotAvailable),
                    new CheckStep("always", "E", TextErrors.ColumnNotEnabled),
                    new CheckStep("always", "U", TextErrors.ColumnNotSupported),
                    new CheckStep("recordId", "L", TextErrors.HostNotReadable),
                    new CheckStep("always", "imageExists", TextErrors.ImageNotFound),
                    new CheckStep("draftId", "O", TextErrors.ImageNotFound),
                },
                new[] { "ayonto_content" },
                new[] { "imageId", "size", "mimeType" },
                new[] { "NOT_AVAILABLE", "COLUMN_NOT_ENABLED", "COLUMN_NOT_SUPPORTED", "HOST_NOT_READABLE", "IMAGE_NOT_FOUND" }),
            new RequestKindSpec(
                "settings.save",
                RequestKinds.SettingsSave,
                "M1",
                "stored",
                true,
                new[]
                {
                    new InputSpec(TextColumns.RecordTable, "required"),
                    new InputSpec(TextColumns.SourceField, "required"),
                    new InputSpec(TextColumns.Data, "required"),
                    new InputSpec(TextColumns.Version, "optional"),
                },
                new[]
                {
                    new CheckStep("always", "V", TextErrors.AdminRequired),
                    new CheckStep("enabled", "U", TextErrors.ColumnNotSupported),
                    new CheckStep("always", "settingsValid", TextErrors.SettingsInvalid),
                    new CheckStep("always", "settingsVersionExpected", TextErrors.VersionConflict),
                },
                new string[0],
                new[] { "version" },
                new[] { "ADMIN_REQUIRED", "COLUMN_NOT_SUPPORTED", "SETTINGS_INVALID", "VERSION_CONFLICT" }),
            new RequestKindSpec(
                "cleanup.run",
                RequestKinds.CleanupRun,
                "M1",
                "stored",
                false,
                new InputSpec[0],
                new CheckStep[0],
                new string[0],
                new[] { "state", "deleted", "emptied" },
                new string[0]),
            new RequestKindSpec(
                "shares.revoke",
                RequestKinds.SharesRevoke,
                "M2",
                "stored",
                true,
                new InputSpec[0],
                new[]
                {
                    new CheckStep("always", "available", TextErrors.NotAvailable),
                    new CheckStep("always", "V", TextErrors.AdminRequired),
                },
                new string[0],
                new[] { "state", "revoked", "kept" },
                new[] { "NOT_AVAILABLE", "ADMIN_REQUIRED" }),
        };
    }

    /// <summary>The settings of a column with type, default and range (contract §9.2).</summary>
    public static class SettingSpecs
    {
        /// <summary>Every setting of the contract, whatever this version of the plug-in knows.</summary>
        public static readonly IReadOnlyList<SettingSpec> Defined = new[]
        {
            new SettingSpec("enabled", "boolean", false, null, null),
            new SettingSpec("markdown.enabled", "boolean", true, null, null, "M2"),
            new SettingSpec("mentions.enabled", "boolean", false, null, null),
            new SettingSpec("mentions.graceSeconds", "integer", 5, 0, 60),
            new SettingSpec("mentions.appId", "string", "", null, 36),
            new SettingSpec("mentions.inApp.enabled", "boolean", true, null, null),
            new SettingSpec("mentions.inApp.title", "string", "", null, 200),
            new SettingSpec("mentions.inApp.body", "string", "", null, 1000),
            new SettingSpec("mentions.inApp.expiryDays", "integer", 14, 1, 90),
            new SettingSpec("mentions.email.enabled", "boolean", false, null, null),
            new SettingSpec("mentions.email.senderQueueId", "string", "", null, 36, "M2"),
            new SettingSpec("mentions.email.subject", "string", "", null, 200),
            new SettingSpec("mentions.email.body", "string", "", null, 4000),
            new SettingSpec("mentions.email.linkText", "string", "", null, 200),
            new SettingSpec("mentions.teams.enabled", "boolean", false, null, null),
            new SettingSpec("mentions.teams.title", "string", "", null, 200),
            new SettingSpec("mentions.teams.body", "string", "", null, 1000),
            new SettingSpec("mentions.teams.linkText", "string", "", null, 200),
            new SettingSpec("mentions.share.enabled", "boolean", false, null, null),
            new SettingSpec("mentions.maxPerInitiatorPerHour", "integer", 30, 1, 500),
            new SettingSpec("mentions.cooldownMinutes", "integer", 60, 0, 10080),
            new SettingSpec("mentions.maxRecipientsPerField", "integer", 20, 1, 200),
            new SettingSpec("mentions.retentionDays", "integer", 0, 0, 3650),
            new SettingSpec("images.enabled", "boolean", false, null, null),
            new SettingSpec("images.maxBytes", "integer", 737280, 1024, 737280),
            new SettingSpec("images.maxPerField", "integer", 20, 1, 100),
            new SettingSpec("images.allowedHosts", "array", null, null, 50),
            new SettingSpec("templates", "array", null, null, 50),
        };

        /// <summary>
        /// The settings of the installed stage. A row with any other cannot be read, and
        /// then its column counts as switched off.
        /// </summary>
        public static readonly IReadOnlyList<SettingSpec> All = Stages.Installed(Defined, setting => setting.AvailableFrom);
    }

    /// <summary>The steps the plug-in type is registered for (contract §6.2).</summary>
    public static class StepSpecs
    {
        public const string Guard = "guard";
        public const string Processing = "processing";
        public const string WriteProtection = "writeProtection";
        public const string DeleteProtection = "deleteProtection";
        public const string RestoreBlock = "restoreBlock";
        public const string Result = "result";
        public const string Delivery = "delivery";

        /// <summary>Every step of the contract, whatever this version of the plug-in answers.</summary>
        public static readonly IReadOnlyList<StepSpec> Defined = new[]
        {
            new StepSpec(Guard, "Create", 10, "synchronous", "ayonto_text", "M1"),
            new StepSpec(Processing, "Create", 20, "synchronous", "ayonto_text", "M1"),
            new StepSpec(WriteProtection, "Update", 10, "synchronous", "ayonto_text", "M1"),
            new StepSpec(DeleteProtection, "Delete", 10, "synchronous", "ayonto_text", "M1"),
            new StepSpec(RestoreBlock, "Restore", 10, "synchronous", "ayonto_text", "M1"),
            new StepSpec(Result, "Retrieve", 40, "synchronous", "ayonto_text", "M1"),
            new StepSpec(Delivery, "Update", 40, "asynchronous", "ayonto_text", "M2", new[] { TextColumns.DeliveryRequestedOn }, true),
        };

        /// <summary>The steps of the installed stage. A call from any other registration is refused.</summary>
        public static readonly IReadOnlyList<StepSpec> All = Stages.Installed(Defined, step => step.AvailableFrom);
    }

    /// <summary>The searches that do not know the whole key (contract §6.5).</summary>
    public static class SearchSpecs
    {
        public static readonly SearchSpec DraftsOfField = new SearchSpec(
            "draftsOfField",
            new[] { "field.read" },
            "keyPrefix",
            "d|{table}|{recordId}|{field}|",
            new[] { "genuine", "plainHash", "notExpired" },
            "savedOnDescending",
            TextLimits.AdoptionCandidates);

        public static readonly SearchSpec UnboundDraftsOfCreator = new SearchSpec(
            "unboundDraftsOfCreator",
            new[] { "field.read" },
            "keyPrefix",
            "dn|{userId}|{table}|",
            new[] { "genuine", "field", "plainHash", "notExpired" },
            "none",
            2);

        public static readonly SearchSpec UnboundDraftsOfCaller = new SearchSpec(
            "unboundDraftsOfCaller",
            new[] { "draft.save" },
            "keyPrefix",
            "dn|{userId}|",
            new[] { "genuine", "notExpired" },
            "none",
            TextLimits.UnboundDraftsPerUser);

        public static readonly SearchSpec OpenRequestsOfCaller = new SearchSpec(
            "openRequestsOfCaller",
            new[] { "guard", "processing" },
            "owner",
            null,
            new[] { "kindRequest", "notExpired" },
            "none",
            TextLimits.OpenRequestsPerUser);

        /// <summary>The newest episode of a person in a field, open or not.</summary>
        public static readonly SearchSpec LastEpisodeOfRecipient = new SearchSpec(
            "lastEpisodeOfRecipient",
            new[] { "mention.register" },
            "keyPrefix",
            "m|{table}|{recordId}|{field}|{recipientUserId}|",
            new[] { "genuine" },
            "episodeDescending",
            1);

        /// <summary>Whether a person was registered on a record within the cool-down, in whichever column.</summary>
        public static readonly SearchSpec RecentMentionsOfRecipient = new SearchSpec(
            "recentMentionsOfRecipient",
            new[] { "mention.register" },
            "keyPrefix",
            "m|{table}|{recordId}|",
            new[] { "genuine", "recipient", "withinCooldown" },
            "none",
            1);

        public static readonly SearchSpec OpenMentionsOfField = new SearchSpec(
            "openMentionsOfField",
            new[] { "field.read", "draft.save", "draft.commit", "draft.bind", "mention.register" },
            "keyPrefix",
            "m|{table}|{recordId}|{field}|",
            new[] { "genuine", "episodeOpen" },
            "keyAscending",
            TextLimits.OpenMentionsSeen);

        public static readonly SearchSpec GrantedShares = new SearchSpec(
            "grantedShares",
            new[] { "shares.revoke" },
            "keyPrefix",
            "m|",
            new[] { "genuine", "shareGranted" },
            "keyAscending",
            TextLimits.SharesPerCall);

        public static readonly IReadOnlyList<SearchSpec> All = new[]
        {
            DraftsOfField,
            UnboundDraftsOfCreator,
            UnboundDraftsOfCaller,
            OpenRequestsOfCaller,
            LastEpisodeOfRecipient,
            RecentMentionsOfRecipient,
            OpenMentionsOfField,
            GrantedShares,
        };
    }

    /// <summary>The clean-up: lock row, protocol, state and phases (contract §8.1).</summary>
    public static class CleanupSpecs
    {
        public const string LockKey = "x|cleanup";
        public const string Quota = "equalShare";

        public static readonly IReadOnlyList<string> Protocol = new[] { "readUnlocked", "lock", "readState", "work", "writeState" };

        public static readonly IReadOnlyList<string> StateFields = new[] { "runStartedOn", "runOpen", "cursors", "lastCallOn", "lastFinishedOn" };

        public static readonly IReadOnlyList<string> ReportedToAll = new[] { "lastRunOn", "due" };

        public static readonly IReadOnlyList<string> ReportedToAdmin = new[] { "overdue" };

        /// <summary>Every phase of the contract, whatever this version of the plug-in walks through.</summary>
        public static readonly IReadOnlyList<CleanupPhaseSpec> Defined = new[]
        {
            new CleanupPhaseSpec("usage", new[] { "u" }, "delete", "M1", new[] { "expired", "planted" }),
            new CleanupPhaseSpec("stale", new[] { "f" }, "empty", "M1", new[] { "columnNotSupported", "staleTooLong", "planted" }),
            new CleanupPhaseSpec("draft", new[] { "d", "dn" }, "delete", "M1", new[] { "expired", "planted" }),
            new CleanupPhaseSpec("mention", new[] { "m" }, "requestAgain", "M2", new[] { "pendingTooLong", "emailSending", "planted" }),
            new CleanupPhaseSpec("request", new[] { "r" }, "delete", "M1", new[] { "expired", "noExpiryAndOld" }),
        };

        /// <summary>The phases of the installed stage. The quota of a call is shared among them.</summary>
        public static readonly IReadOnlyList<CleanupPhaseSpec> Phases = Stages.Installed(Defined, phase => phase.AvailableFrom);
    }

    /// <summary>
    /// How a registered mention is delivered (contract §10.2 to §10.4): the words and values
    /// the step `delivery` works with. What it does with them is in `Delivery/`.
    /// </summary>
    public static class DeliverySpecs
    {
        public const string Share = "share";
        public const string InApp = "inApp";
        public const string Email = "email";
        public const string Teams = "teams";

        public const string MentionsDisabled = "MENTIONS_DISABLED";
        public const string ChannelDisabled = "CHANNEL_DISABLED";
        public const string RecordGone = "RECORD_GONE";
        public const string RecipientInvalid = "RECIPIENT_INVALID";
        public const string ShareFailed = "SHARE_FAILED";
        public const string ShareIneffective = "SHARE_INEFFECTIVE";
        public const string NotificationFailed = "NOTIFICATION_FAILED";
        public const string SenderMissing = "SENDER_MISSING";
        public const string AddressMissing = "ADDRESS_MISSING";
        public const string SendFailed = "SEND_FAILED";
        public const string NotSent = "NOT_SENT";
        public const string ActivityGone = "ACTIVITY_GONE";
        public const string TeamsNotInstalled = "TEAMS_NOT_INSTALLED";
        public const string HandoverFailed = "HANDOVER_FAILED";
        public const string TimedOut = "TIMED_OUT";
        public const string Internal = "INTERNAL";

        /// <summary>The names of the two parts of `ayonto_data` of a mention.</summary>
        public const string TextsPart = "texts";
        public const string DeliveryPart = "delivery";

        public const string InAppLink = "?pagetype=entityrecord&etn={table}&id={recordId}";
        public const string InAppLinkWithApp = "?appid={appId}&pagetype=entityrecord&etn={table}&id={recordId}";
        public const string AbsoluteLink = "{webApplication}/main.aspx?pagetype=entityrecord&etn={table}&id={recordId}";
        public const string AbsoluteLinkWithApp = "{webApplication}/main.aspx?appid={appId}&pagetype=entityrecord&etn={table}&id={recordId}";
        public const string EmailHtml = "<p>{body}</p><p><a href=\"{link}\">{linkText}</a></p>";

        public const string InAppActionGerman = "Datensatz öffnen";
        public const string InAppActionEnglish = "Open record";

        /// <summary>The table the optional Teams solution brings. The core solution never depends on it.</summary>
        public const string TeamsTable = "ayonto_teamsmessage";

        /// <summary>The channels in the order they are worked on.</summary>
        public static readonly IReadOnlyList<string> Order = new[] { Share, InApp, Email, Teams };

        /// <summary>The column of the mention that keeps the status of each channel.</summary>
        public static readonly IReadOnlyList<KeyValuePair<string, string>> StatusColumns = new[]
        {
            new KeyValuePair<string, string>(Share, TextColumns.ShareStatus),
            new KeyValuePair<string, string>(InApp, TextColumns.InAppStatus),
            new KeyValuePair<string, string>(Email, TextColumns.EmailStatus),
            new KeyValuePair<string, string>(Teams, TextColumns.TeamsStatus),
        };

        /// <summary>What a mention starts with, per channel and for the share.</summary>
        public static readonly IReadOnlyList<KeyValuePair<string, int>> AtRegistration = new[]
        {
            new KeyValuePair<string, int>("channelOn", ChannelStatuses.Pending),
            new KeyValuePair<string, int>("channelOff", ChannelStatuses.Notrequested),
            new KeyValuePair<string, int>("shareOn", ShareStatuses.Pending),
            new KeyValuePair<string, int>("shareOff", ShareStatuses.None),
            new KeyValuePair<string, int>("shareNotAllowed", ShareStatuses.Denied),
        };

        /// <summary>Why a channel failed or was skipped. No client ever sees these codes.</summary>
        public static readonly IReadOnlyList<DeliveryCodeSpec> Codes = new[]
        {
            new DeliveryCodeSpec(MentionsDisabled, "skipped", Order),
            new DeliveryCodeSpec(ChannelDisabled, "skipped", Order),
            new DeliveryCodeSpec(RecordGone, "skipped", Order),
            new DeliveryCodeSpec(RecipientInvalid, "skipped", Order),
            new DeliveryCodeSpec(ShareFailed, "failed", new[] { Share }),
            new DeliveryCodeSpec(ShareIneffective, "failed", new[] { Share }),
            new DeliveryCodeSpec(NotificationFailed, "failed", new[] { InApp }),
            new DeliveryCodeSpec(SenderMissing, "failed", new[] { Email }),
            new DeliveryCodeSpec(AddressMissing, "failed", new[] { Email }),
            new DeliveryCodeSpec(SendFailed, "failed", new[] { Email }),
            new DeliveryCodeSpec(NotSent, "failed", new[] { Email }),
            new DeliveryCodeSpec(ActivityGone, "failed", new[] { Email }),
            new DeliveryCodeSpec(TeamsNotInstalled, "skipped", new[] { Teams }),
            new DeliveryCodeSpec(HandoverFailed, "failed", new[] { Teams }),
            new DeliveryCodeSpec(TimedOut, "failed", Order),
            new DeliveryCodeSpec(Internal, "failed", Order),
        };

        /// <summary>What a mention keeps of the texts it sent, by channel.</summary>
        public static readonly IReadOnlyList<KeyValuePair<string, IReadOnlyList<string>>> TextFields = new[]
        {
            new KeyValuePair<string, IReadOnlyList<string>>(InApp, new[] { "title", "body" }),
            new KeyValuePair<string, IReadOnlyList<string>>(Email, new[] { "subject", "body", "linkText" }),
            new KeyValuePair<string, IReadOnlyList<string>>(Teams, new[] { "title", "body", "linkText" }),
        };

        /// <summary>What a mention keeps of each channel besides its status.</summary>
        public static readonly IReadOnlyList<KeyValuePair<string, IReadOnlyList<string>>> DeliveryFields = new[]
        {
            new KeyValuePair<string, IReadOnlyList<string>>(Share, new[] { "on", "code" }),
            new KeyValuePair<string, IReadOnlyList<string>>(InApp, new[] { "on", "code", "notificationId" }),
            new KeyValuePair<string, IReadOnlyList<string>>(Email, new[] { "on", "code" }),
            new KeyValuePair<string, IReadOnlyList<string>>(Teams, new[] { "on", "code" }),
        };

        public static readonly IReadOnlyList<string> Placeholders = new[] { "actor", "record", "table", "field" };

        /// <summary>The texts that go out where the column has none of its own.</summary>
        public static readonly IReadOnlyList<DefaultTextSpec> DefaultTexts = new[]
        {
            new DefaultTextSpec("mentions.inApp.title", "{{actor}} hat Sie erwähnt", "{{actor}} mentioned you"),
            new DefaultTextSpec("mentions.inApp.body", "{{table}}: {{record}}, Feld „{{field}}“", "{{table}}: {{record}}, field “{{field}}”"),
            new DefaultTextSpec("mentions.email.subject", "{{actor}} hat Sie erwähnt: {{record}}", "{{actor}} mentioned you: {{record}}"),
            new DefaultTextSpec("mentions.email.body", "{{actor}} hat Sie im Feld „{{field}}“ erwähnt.\n{{table}}: {{record}}", "{{actor}} mentioned you in the field “{{field}}”.\n{{table}}: {{record}}"),
            new DefaultTextSpec("mentions.email.linkText", "Datensatz öffnen", "Open record"),
            new DefaultTextSpec("mentions.teams.title", "{{actor}} hat Sie erwähnt", "{{actor}} mentioned you"),
            new DefaultTextSpec("mentions.teams.body", "{{table}}: {{record}}, Feld „{{field}}“", "{{table}}: {{record}}, field “{{field}}”"),
            new DefaultTextSpec("mentions.teams.linkText", "Datensatz öffnen", "Open record"),
        };

        /// <summary>How long each text may be once its placeholders are replaced.</summary>
        public static readonly IReadOnlyList<KeyValuePair<string, int>> Cuts = new[]
        {
            new KeyValuePair<string, int>("inApp.title", TextLimits.InAppTitleMaxLength),
            new KeyValuePair<string, int>("inApp.body", TextLimits.InAppBodyMaxLength),
            new KeyValuePair<string, int>("email.subject", TextLimits.EmailSubjectMaxLength),
            new KeyValuePair<string, int>("teams.title", TextLimits.TeamsTitleMaxLength),
            new KeyValuePair<string, int>("teams.body", TextLimits.TeamsBodyMaxLength),
            new KeyValuePair<string, int>("teams.linkText", TextLimits.TeamsTitleMaxLength),
        };

        /// <summary>The values of `statuscode` with which an e-mail activity counts as sent.</summary>
        public static readonly IReadOnlyList<int> ActivitySent = new[] { 2, 3 };

        /// <summary>The values with which it counts as failed. Every other value means waiting.</summary>
        public static readonly IReadOnlyList<int> ActivityFailed = new[] { 1, 5, 8 };

        /// <summary>The columns of the row for the Teams solution and what each of them holds.</summary>
        public static readonly IReadOnlyList<KeyValuePair<string, string>> TeamsColumns = new[]
        {
            new KeyValuePair<string, string>("ayonto_name", "eventId"),
            new KeyValuePair<string, string>("ayonto_eventid", "eventId"),
            new KeyValuePair<string, string>("ayonto_mentionid", "mentionId"),
            new KeyValuePair<string, string>("ayonto_recipientuserid", "recipientUserId"),
            new KeyValuePair<string, string>("ayonto_title", "title"),
            new KeyValuePair<string, string>("ayonto_body", "body"),
            new KeyValuePair<string, string>("ayonto_link", "link"),
            new KeyValuePair<string, string>("ayonto_linktext", "linkText"),
        };
    }

    /// <summary>The smaller rules: field state rank, adoption, own writes, request row, service rows.</summary>
    public static class TextRules
    {
        public const string PluginAssembly = "Ayonto.Mention.Ingest";
        public const string PluginType = "Ayonto.Mention.Ingest.TextRequestPlugin";
        public const int SchemaVersion = 1;
        public const int RulesVersion = 1;
        public const string OwnWriteVariable = "ayonto_text.own_write";

        public static readonly IReadOnlyList<KeyValuePair<string, string>> FieldStateRank = new[]
        {
            new KeyValuePair<string, string>("plainTooLong", "oversize"),
            new KeyValuePair<string, string>("noFieldState", "none"),
            new KeyValuePair<string, string>("unformattedFits", "plain"),
            new KeyValuePair<string, string>("unformattedWithoutPeople", "none"),
            new KeyValuePair<string, string>("matches", "current"),
            new KeyValuePair<string, string>("unformattedForWriter", "plain"),
            new KeyValuePair<string, string>("emptyFieldState", "none"),
            new KeyValuePair<string, string>("staleTooLong", "none"),
            new KeyValuePair<string, string>("otherwise", "stale"),
        };

        public const string AdoptionPrecondition = "plainLengthAllowed";

        public static readonly IReadOnlyList<string> AdoptionConditions = new[] { "hashMatches", "adoptionRight", "versionCurrent" };

        public static readonly IReadOnlyList<AdoptionAlternative> AdoptionAlternatives = new[]
        {
            new AdoptionAlternative("a", new[] { "S" }, null),
            new AdoptionAlternative("b", new[] { "M", "K" }, "modifiedon"),
            new AdoptionAlternative("c", new[] { "N", "C" }, "createdon"),
        };

        public static readonly IReadOnlyList<string> RequestClientColumns = new[] { "ayonto_textid", "ayonto_key", "ayonto_name", "ayonto_kind", "ayonto_schemaversion", "ayonto_requestkind" };

        public static readonly IReadOnlyList<string> RequestPluginColumns = new[] { "ayonto_requeststatus", "ayonto_errorcode", "ayonto_result", "ayonto_expireson" };

        public static readonly IReadOnlyList<string> RequestContentColumns = new[] { "ayonto_markdown", "ayonto_plainhash", "ayonto_data", "ayonto_content" };

        public static readonly IReadOnlyList<KeyValuePair<string, bool>> RequestToleratedDefaults = new[]
        {
            new KeyValuePair<string, bool>("ayonto_episodeopen", false),
        };

        public static readonly IReadOnlyList<string> WriteOrder = new[] { "maintenance", "usage", "settings", "fieldstate", "draft", "image", "mention", "request" };

        public static readonly IReadOnlyList<string> WrittenLocking = new[] { "maintenance", "usage" };

        public static readonly IReadOnlyList<string> ResultStepAnswersIf = new[] { "request", "done", "computed", "createdByCaller", "sameUser", "notExpired" };

        public static readonly IReadOnlyList<string> ResultStepUncachedSupportCheck = new[] { "field.read" };

        public static readonly IReadOnlyList<string> UncachedSupportCheck = new[] { "field.read", "draft.commit", "draft.bind", "settings.save", "cleanup.run" };

        public static readonly IReadOnlyList<RowKindSpec> RowKindSpecs = new[]
        {
            new RowKindSpec("settings", "system", new[] { "s|{table}|{field}" }, new[] { "ayonto_recordtable", "ayonto_sourcefield", "ayonto_data", "ayonto_version", "ayonto_actoruserid", "ayonto_savedon" }, new string[0], "never"),
            new RowKindSpec("fieldstate", "system", new[] { "f|{table}|{recordId}|{field}" }, new[] { "ayonto_recordtable", "ayonto_recordid", "ayonto_sourcefield", "ayonto_plainhash", "ayonto_version", "ayonto_rulesversion", "ayonto_actoruserid", "ayonto_data", "ayonto_savedon" }, new[] { "ayonto_markdown", "ayonto_stalesince" }, "never"),
            new RowKindSpec("draft", "system", new[] { "d|{table}|{recordId}|{field}|{userId}", "dn|{userId}|{table}|{draftId}|{field}" }, new[] { "ayonto_recordtable", "ayonto_sourcefield", "ayonto_actoruserid", "ayonto_plainhash", "ayonto_sequence", "ayonto_rulesversion", "ayonto_data", "ayonto_size", "ayonto_savedon", "ayonto_expireson" }, new[] { "ayonto_recordid", "ayonto_draftid", "ayonto_markdown", "ayonto_version" }, "draftTtlHours"),
            new RowKindSpec("mention", "system", new[] { "m|{table}|{recordId}|{field}|{recipientUserId}|{episode}" }, new[] { "ayonto_recordtable", "ayonto_recordid", "ayonto_sourcefield", "ayonto_actoruserid", "ayonto_recipientuserid", "ayonto_eventid", "ayonto_episode", "ayonto_episodeopen", "ayonto_inappstatus", "ayonto_emailstatus", "ayonto_teamsstatus", "ayonto_sharestatus", "ayonto_data" }, new[] { "ayonto_deliveryrequestedon", "ayonto_expireson" }, "retentionDays"),
            new RowKindSpec("image", "system", new[] { "i|{table}|{recordId}|{field}|{sha256}", "in|{table}|{draftId}|{field}|{sha256}" }, new[] { "ayonto_recordtable", "ayonto_sourcefield", "ayonto_actoruserid", "ayonto_content", "ayonto_contenthash", "ayonto_size", "ayonto_data" }, new[] { "ayonto_recordid", "ayonto_draftid", "ayonto_expireson" }, "unboundImageTtlHours"),
            new RowKindSpec("request", "caller", new[] { "r|{requestId}" }, new[] { "ayonto_requestkind", "ayonto_requeststatus", "ayonto_expireson" }, new[] { "ayonto_recordtable", "ayonto_recordid", "ayonto_sourcefield", "ayonto_draftid", "ayonto_recipientuserid", "ayonto_markdown", "ayonto_plainhash", "ayonto_version", "ayonto_sequence", "ayonto_rulesversion", "ayonto_data", "ayonto_content", "ayonto_contenthash", "ayonto_errorcode", "ayonto_result" }, "requestTtlMinutes"),
            new RowKindSpec("maintenance", "system", new[] { "x|cleanup" }, new[] { "ayonto_data", "ayonto_savedon" }, new string[0], "never"),
            new RowKindSpec("usage", "system", new[] { "u|{userId}|{day}" }, new[] { "ayonto_actoruserid", "ayonto_size", "ayonto_savedon", "ayonto_expireson" }, new[] { "ayonto_data" }, "usageRowTtlHours"),
        };
    }
}
