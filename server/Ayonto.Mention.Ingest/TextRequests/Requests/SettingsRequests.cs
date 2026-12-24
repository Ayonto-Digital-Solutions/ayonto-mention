using System;
using Ayonto.Mention.Ingest.Json;

namespace Ayonto.Mention.Ingest.TextRequests
{
    /// <summary>`settings.read`: whether and how a column uses the tool (contract §6.8.1).</summary>
    internal static class SettingsRead
    {
        /// <summary>At create nothing is checked and nothing but the request row is written.</summary>
        public static RequestOutcome Create()
        {
            return RequestOutcome.Done(null);
        }

        /// <summary>At retrieve: the settings row and the state of the clean-up, for the retrieving user.</summary>
        public static RequestOutcome Compute(RequestContext request)
        {
            var checks = new FieldChecks(request);

            // Enabled means `E` and `U`. Without `E` the metadata are not asked.
            bool enabled = checks.Enabled() && checks.Supported(false);
            ColumnSettings settings = checks.Settings;
            TextRow row = checks.SettingsRow;
            bool admin = FieldChecks.IsAdmin(request);

            TextRow lockRow = request.Rows.Genuine(request.Rows.Find(CleanupSpecs.LockKey, TextColumns.Data));
            CleanupState state = CleanupState.Read(lockRow == null ? null : lockRow.Values.Text(TextColumns.Data));

            var text = new JsonText()
                .BeginObject()
                .Member("enabled", enabled)
                .Member("version", row == null ? 0 : row.Values.Number(TextColumns.Version) ?? 0)
                .Name("markdown").BeginObject()
                    .Member("enabled", settings.Flag(ColumnSettings.MarkdownEnabledPath))
                    .EndObject()
                .Name("mentions").BeginObject()
                    .Member("enabled", settings.Flag(ColumnSettings.MentionsEnabledPath))
                    .Member("graceSeconds", settings.Number("mentions.graceSeconds"))
                    .Member("maxRecipientsPerField", settings.Number("mentions.maxRecipientsPerField"))
                    .EndObject()
                .Name("images").BeginObject()
                    .Member("enabled", settings.Flag("images.enabled"))
                    .Member("maxBytes", settings.Number("images.maxBytes"))
                    .Member("maxPerField", settings.Number("images.maxPerField"));
            text.Name("allowedHosts");
            settings.WriteHosts(text);
            text.EndObject();
            text.Name("templates");
            settings.WriteTemplates(text);
            text.Name("limits").BeginObject()
                .Member("markdownMaxLength", TextLimits.MarkdownMaxLength)
                .Member("draftDataMaxLength", TextLimits.DraftDataMaxLength)
                .Member("directoryMaxEntries", TextLimits.DirectoryMaxEntries)
                .Member("imageMaxBytes", TextLimits.ImageMaxBytes)
                .EndObject();
            text.Name("cleanup").BeginObject()
                .Member("lastRunOn", state.RunStartedOn)
                .Member("due", state.IsDue(request.Now));
            if (admin)
            {
                text.Member("overdue", state.IsOverdue(request.Now, row == null ? null : row.CreatedOn));
            }

            text.EndObject().Member("admin", admin);
            if (admin)
            {
                // The templates stand in the result once, not twice.
                text.Name("settings").BeginObject();
                settings.WriteMembers(text, false);
                text.EndObject();
            }

            return RequestOutcome.Done(text.EndObject().ToString());
        }
    }

    /// <summary>`settings.save`: creates or changes the settings of a column (contract §6.8.10).</summary>
    internal static class SettingsSave
    {
        public static RequestOutcome Run(RequestContext request)
        {
            if (!FieldChecks.IsAdmin(request))
            {
                return RequestOutcome.Rejected(TextErrors.AdminRequired);
            }

            JsonValue json;
            string problem;
            if (!JsonReader.TryRead(request.Request.Text(TextColumns.Data), out json, out problem)
                || json.Kind != JsonKind.Object)
            {
                return RequestOutcome.Rejected(TextErrors.SettingsInvalid);
            }

            // Only a column that is enabled afterwards has to be supported. Switching off
            // always works. A value that is no yes/no does not ask, and the next step refuses.
            bool? enabled = ColumnSettings.EnabledIn(json);
            if (enabled == true && !new FieldChecks(request).Supported(true))
            {
                return RequestOutcome.Rejected(TextErrors.ColumnNotSupported);
            }

            ColumnSettings settings;
            if (!ColumnSettings.TryRead(json, out settings) || settings.EmailLacksSender)
            {
                return RequestOutcome.Rejected(TextErrors.SettingsInvalid);
            }

            // Measured is what is written into the row: the complete settings.
            string stored = settings.ToStoredText();
            if (stored.Length > TextLimits.SettingsMaxLength)
            {
                return RequestOutcome.Rejected(TextErrors.SettingsInvalid);
            }

            string key = TextKeys.Settings(request.Table, request.Field);
            TextRow found = request.Rows.Find(key, TextColumns.Version);
            TextRow own = request.Rows.Genuine(found);
            int counter = own == null ? 0 : own.Values.Number(TextColumns.Version) ?? 0;
            int? expected = request.Request.Number(TextColumns.Version);
            if (expected.HasValue && expected.Value != counter)
            {
                return RequestOutcome.Rejected(TextErrors.VersionConflict);
            }

            request.Rows.Write(found, RowKinds.Settings, key, new RowValues()
                .Set(TextColumns.RecordTable, request.Table)
                .Set(TextColumns.SourceField, request.Field)
                .Set(TextColumns.Data, stored)
                .Set(TextColumns.Version, counter + 1)
                .Set(TextColumns.ActorUserId, request.Caller)
                .Set(TextColumns.SavedOn, request.Now));
            return RequestOutcome.Done(new JsonText().BeginObject().Member("version", counter + 1).EndObject().ToString());
        }
    }
}
