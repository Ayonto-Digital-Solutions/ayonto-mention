using System;

namespace Ayonto.Mention.Ingest.TextRequests
{
    /// <summary>
    /// The adoption rule (contract §6.6): the one place that decides when a draft becomes
    /// the valid version of a field. `draft.commit`, `draft.bind`, `draft.save` for the
    /// draft it replaces and the adoption that `field.read` catches up on all come here;
    /// none of them has a rule of its own.
    /// </summary>
    internal static class Adoption
    {
        public static readonly string[] FieldStateColumns =
        {
            TextColumns.PlainHash,
            TextColumns.Version,
            TextColumns.RulesVersion,
            TextColumns.ActorUserId,
            TextColumns.Data,
            TextColumns.Markdown,
            TextColumns.SavedOn,
            TextColumns.StaleSince,
        };

        public static readonly string[] DraftColumns =
        {
            TextColumns.RecordTable,
            TextColumns.SourceField,
            TextColumns.RecordId,
            TextColumns.DraftId,
            TextColumns.ActorUserId,
            TextColumns.PlainHash,
            TextColumns.Sequence,
            TextColumns.RulesVersion,
            TextColumns.Data,
            TextColumns.Markdown,
            TextColumns.Size,
            TextColumns.SavedOn,
            TextColumns.ExpiresOn,
            TextColumns.Version,
        };

        public static TimeSpan Grace
        {
            get { return TimeSpan.FromSeconds(TextLimits.AdoptionGraceSeconds); }
        }

        /// <summary>The precondition: above the length limit there is no Markdown, so nothing is adopted.</summary>
        public static bool PlainLengthAllowed(HostRecord record)
        {
            return PlainText.WithinLimit(record.PlainText);
        }

        /// <summary>Condition 1: the draft belongs to the plain text in the host column.</summary>
        public static bool HashMatches(TextRow draft, HostRecord record)
        {
            return PlainText.HashFits(draft.Values.Text(TextColumns.PlainHash), record.PlainText);
        }

        /// <summary>
        /// Condition 2: the editor of the draft may. Either he last saved the record, the
        /// draft is not much younger than that save and there is no version of this text
        /// yet (b), or there is no version at all, he created the record and the draft is
        /// not much younger than that (c), or he has write access right now (a). The two
        /// that cost no call are asked first.
        ///
        /// (b) stands for the text he saved himself. Where a version already belongs to the
        /// text, the draft changes nothing but the formatting of it, perhaps somebody
        /// else's, and for that only write access counts.
        /// </summary>
        public static bool EditorMay(FieldChecks checks, TextRow draft, TextRow fieldState)
        {
            Guid editor;
            DateTime? savedOn = draft.Values.Time(TextColumns.SavedOn);
            if (!TextKeys.TryReadId(draft.Values.Text(TextColumns.ActorUserId), out editor) || !savedOn.HasValue)
            {
                return false;
            }

            HostRecord record = checks.Record;
            if (record.ModifiedBy == editor
                && savedOn.Value <= record.ModifiedOn + Grace
                && NoVersionOfThisText(fieldState, record))
            {
                return true;
            }

            if (CreatorMay(record, draft, fieldState))
            {
                return true;
            }

            return checks.WritableFor(editor);
        }

        /// <summary>Possibility (c) alone: no version yet, the editor created the record, and the draft is from then.</summary>
        public static bool CreatorMay(HostRecord record, TextRow draft, TextRow fieldState)
        {
            Guid editor;
            DateTime? savedOn = draft.Values.Time(TextColumns.SavedOn);
            return fieldState == null
                && savedOn.HasValue
                && TextKeys.TryReadId(draft.Values.Text(TextColumns.ActorUserId), out editor)
                && record.CreatedBy == editor
                && savedOn.Value <= record.CreatedOn + Grace;
        }

        /// <summary>`K`: there is no field state, or it does not belong to the plain text.</summary>
        public static bool NoVersionOfThisText(TextRow fieldState, HostRecord record)
        {
            return fieldState == null
                || !PlainText.HashFits(fieldState.Values.Text(TextColumns.PlainHash), record.PlainText);
        }

        /// <summary>
        /// Condition 3: the field state does not belong to the plain text, or it has the
        /// version the draft is based on. Without a field state this always holds. A draft
        /// based on no version against a field state that fits does not.
        /// </summary>
        public static bool VersionCurrent(TextRow draft, TextRow fieldState, HostRecord record)
        {
            if (NoVersionOfThisText(fieldState, record))
            {
                return true;
            }

            int? based = draft.Values.Number(TextColumns.Version);
            return based.HasValue && based == fieldState.Values.Number(TextColumns.Version);
        }

        /// <summary>
        /// The whole rule for the draft that a `draft.save` is about to replace (§6.8.3).
        /// Its text may have been saved without a `draft.commit` that followed in time, and
        /// once it is overwritten nothing could catch up on it.
        ///
        /// What costs no call is asked first, so that a save while somebody types reads
        /// nothing in addition. `U` is asked without the cache, like everywhere a service
        /// row changes because of the host value (§6.5).
        /// </summary>
        public static bool AllowsReplaced(
            RequestContext request,
            FieldChecks checks,
            TextRow draft,
            out TextRow fieldStateFound)
        {
            fieldStateFound = null;
            if (!PlainLengthAllowed(checks.Record) || !HashMatches(draft, checks.Record))
            {
                return false;
            }

            fieldStateFound = request.Rows.Find(
                TextKeys.FieldState(request.Table, request.RecordId, request.Field),
                FieldStateColumns);
            TextRow fieldState = request.Rows.Genuine(fieldStateFound);
            return VersionCurrent(draft, fieldState, checks.Record)
                && checks.Supported(true)
                && EditorMay(checks, draft, fieldState);
        }

        /// <summary>
        /// Adopts: replaces the field state by the draft's content with the next version
        /// number, deletes the draft, and closes the episodes of who is no longer named.
        /// Always in this order. Returns the new version.
        /// </summary>
        public static int Adopt(RequestContext request, TextRow fieldStateFound, TextRow draft)
        {
            AdoptedVersion adopted = WriteFieldState(request, fieldStateFound, draft);
            request.Rows.Delete(draft);
            Episodes.Close(request, adopted);
            return adopted.Number;
        }

        /// <summary>
        /// Writes the content of a draft as the new version of the field state. What becomes
        /// of the draft is the caller's, and so is closing the episodes after it
        /// (<see cref="Episodes.Close"/>).
        /// </summary>
        public static AdoptedVersion WriteFieldState(RequestContext request, TextRow fieldStateFound, TextRow draft)
        {
            return WriteFieldState(
                request,
                fieldStateFound,
                draft.Values.Text(TextColumns.Markdown),
                draft.Values.Text(TextColumns.PlainHash),
                draft.Values.Text(TextColumns.Data),
                draft.Values.Number(TextColumns.RulesVersion) ?? TextRules.RulesVersion,
                draft.Values.Text(TextColumns.ActorUserId));
        }

        /// <summary>Writes a new version of the field state. A planted row under the key counts as none.</summary>
        public static AdoptedVersion WriteFieldState(
            RequestContext request,
            TextRow fieldStateFound,
            string markdown,
            string plainHash,
            string data,
            int rulesVersion,
            string actorUserId)
        {
            TextRow own = request.Rows.Genuine(fieldStateFound);
            int version = (own == null ? 0 : own.Values.Number(TextColumns.Version) ?? 0) + 1;
            var values = new RowValues()
                .Set(TextColumns.RecordTable, request.Table)
                .Set(TextColumns.RecordId, request.RecordId)
                .Set(TextColumns.SourceField, request.Field)
                .Set(TextColumns.Markdown, string.IsNullOrEmpty(markdown) ? null : markdown)
                .Set(TextColumns.PlainHash, plainHash)
                .Set(TextColumns.Data, string.IsNullOrEmpty(data) ? Directory.Empty : data)
                .Set(TextColumns.RulesVersion, rulesVersion)
                .Set(TextColumns.ActorUserId, actorUserId)
                .Set(TextColumns.Version, version)
                .Set(TextColumns.SavedOn, request.Now)
                .Set(TextColumns.StaleSince, null);
            request.Rows.Write(
                fieldStateFound,
                RowKinds.Fieldstate,
                TextKeys.FieldState(request.Table, request.RecordId, request.Field),
                values);
            return new AdoptedVersion(
                version,
                Directory.People(own == null ? null : own.Values.Text(TextColumns.Data)),
                Directory.People(data));
        }

        /// <summary>The caller's own row of a kind, if it is there and not dead.</summary>
        public static TextRow Live(RequestContext request, TextRow found)
        {
            TextRow own = request.Rows.Genuine(found);
            return own != null && !own.IsExpired(request.Now) ? own : null;
        }

        public static bool HasMarkdown(TextRow fieldState)
        {
            return !string.IsNullOrEmpty(fieldState.Values.Text(TextColumns.Markdown));
        }

        /// <summary>The directory of the version is not empty.</summary>
        public static bool NamesPeople(TextRow fieldState)
        {
            return Directory.People(fieldState.Values.Text(TextColumns.Data)).Count > 0;
        }
    }
}
