using System;
using System.Collections.Generic;

namespace Ayonto.Mention.Ingest.TextRequests
{
    /// <summary>
    /// `field.read`: the valid Markdown version of a field (contract §6.8.2).
    ///
    /// At create it checks the caller, catches up on an adoption the saving control did
    /// not get to (§6.9) and keeps the books on stale versions. At retrieve it checks the
    /// retrieving user again and works out the answer; then it writes nothing.
    /// </summary>
    internal static class FieldRead
    {
        public const string Oversize = "oversize";
        public const string None = "none";
        public const string Current = "current";
        public const string Stale = "stale";

        /// <summary>A version without formatting that names people: its directory is the answer.</summary>
        public const string Plain = "plain";

        public static TimeSpan StaleLifetime
        {
            get { return TimeSpan.FromDays(TextLimits.StaleVersionDays); }
        }

        /// <summary>At create: checks, late adoption, stale bookkeeping. No result is stored.</summary>
        public static RequestOutcome Create(RequestContext request)
        {
            var checks = new FieldChecks(request);

            // Without the cache: what follows may change a field state because of the host value.
            string refused = checks.EnabledSupportedReadable(true);
            if (refused != null)
            {
                return RequestOutcome.Rejected(refused);
            }

            HostRecord record = checks.Record;
            TextRow found = request.Rows.Find(
                TextKeys.FieldState(request.Table, request.RecordId, request.Field),
                Adoption.FieldStateColumns);
            TextRow fieldState = request.Rows.Genuine(found);

            if (!PlainText.WithinLimit(record.PlainText))
            {
                // Nothing is caught up on. A version with Markdown is treated as stale, even if it fits.
                if (fieldState != null && Adoption.HasMarkdown(fieldState) && !StaleSince(fieldState).HasValue)
                {
                    MarkStale(request, fieldState, request.Now);
                }

                return RequestOutcome.Done(null);
            }

            if (CatchUp(request, checks, found, fieldState))
            {
                // The field state was just written and belongs to the plain text.
                return RequestOutcome.Done(null);
            }

            if (fieldState == null)
            {
                return RequestOutcome.Done(null);
            }

            if (Fits(fieldState, record))
            {
                if (StaleSince(fieldState).HasValue)
                {
                    MarkStale(request, fieldState, null);
                }
            }
            else if (Adoption.HasMarkdown(fieldState) && !StaleSince(fieldState).HasValue)
            {
                MarkStale(request, fieldState, request.Now);
            }

            return RequestOutcome.Done(null);
        }

        /// <summary>At retrieve: checks the retrieving user anew and works out the answer. Writes nothing.</summary>
        public static RequestOutcome Compute(RequestContext request)
        {
            var checks = new FieldChecks(request);

            // Without the cache here as well. A column that was secured a moment ago comes
            // back empty for a user without the right to it, and an answer worked out on
            // that would hand over the Markdown of a text the user no longer sees.
            string refused = checks.EnabledSupportedReadable(true);
            if (refused != null)
            {
                return RequestOutcome.Rejected(refused);
            }

            HostRecord record = checks.Record;
            if (!PlainText.WithinLimit(record.PlainText))
            {
                return RequestOutcome.Done(new JsonText().BeginObject().Member("state", Oversize).EndObject().ToString());
            }

            // The hash of the plain text as the retrieving user sees it.
            string storedHash = PlainText.Hash(record.PlainText);
            TextRow fieldState = request.Rows.Genuine(request.Rows.Find(
                TextKeys.FieldState(request.Table, request.RecordId, request.Field),
                Adoption.FieldStateColumns));

            string state = StateOf(request, checks, fieldState);
            int version = fieldState == null ? 0 : fieldState.Values.Number(TextColumns.Version) ?? 0;
            if (string.Equals(state, None, StringComparison.Ordinal))
            {
                return RequestOutcome.Done(new JsonText()
                    .BeginObject()
                    .Member("state", state)
                    .Member("version", version)
                    .Member("storedHash", storedHash)
                    .Member("draftSequence", DraftSequence(request))
                    .EndObject()
                    .ToString());
            }

            // No Markdown, and nobody is named as the author: what is delivered is no version.
            if (string.Equals(state, Plain, StringComparison.Ordinal))
            {
                return RequestOutcome.Done(new JsonText()
                    .BeginObject()
                    .Member("state", state)
                    .Member("version", version)
                    .Member("rulesVersion", fieldState.Values.Number(TextColumns.RulesVersion) ?? TextRules.RulesVersion)
                    .Member("storedHash", storedHash)
                    .Member("modifiedOn", fieldState.Values.Time(TextColumns.SavedOn))
                    .Name("directory").Raw(Directory.ListText(fieldState.Values.Text(TextColumns.Data)))
                    .Member("draftSequence", DraftSequence(request))
                    .EndObject()
                    .ToString());
            }

            // A stale version can hold text that has since been removed from the field.
            // Who may only read has no right to it.
            if (string.Equals(state, Stale, StringComparison.Ordinal) && !checks.Writable())
            {
                return RequestOutcome.Done(new JsonText()
                    .BeginObject()
                    .Member("state", state)
                    .Member("storedHash", storedHash)
                    .Member("withheld", true)
                    .EndObject()
                    .ToString());
            }

            RequestOutcome outcome = RequestOutcome.Done(new JsonText()
                .BeginObject()
                .Member("state", state)
                .Member("version", version)
                .Member("rulesVersion", fieldState.Values.Number(TextColumns.RulesVersion) ?? TextRules.RulesVersion)
                .Member("storedHash", storedHash)
                .Member("actorUserId", fieldState.Values.Text(TextColumns.ActorUserId))
                .Member("modifiedOn", fieldState.Values.Time(TextColumns.SavedOn))
                .Name("directory").Raw(Directory.ListText(fieldState.Values.Text(TextColumns.Data)))
                .Member("withheld", false)
                .Member("draftSequence", DraftSequence(request))
                .EndObject()
                .ToString());
            outcome.Output[TextColumns.Markdown] = fieldState.Values.Text(TextColumns.Markdown);
            return outcome;
        }

        /// <summary>
        /// The state of a field whose text is not too long: the first line of the table
        /// "Welcher Zustand gilt" (contract §6.8, `field.read`) that applies.
        ///
        /// A version without formatting for a text that is not empty is never `current`. A
        /// control of 2.0 would take the missing Markdown for an empty text and show an
        /// empty field; `plain` it does not know, and shows the text as it is.
        /// </summary>
        private static string StateOf(RequestContext request, FieldChecks checks, TextRow fieldState)
        {
            if (fieldState == null)
            {
                return None;
            }

            bool fits = Fits(fieldState, checks.Record);
            if (Adoption.HasMarkdown(fieldState))
            {
                if (fits)
                {
                    return Current;
                }

                DateTime? since = StaleSince(fieldState);
                return since.HasValue && request.Now - since.Value > StaleLifetime ? None : Stale;
            }

            if (checks.Record.PlainText.Length == 0)
            {
                return fits ? Current : None;
            }

            if (!Adoption.NamesPeople(fieldState))
            {
                return None;
            }

            // Whom the text named before it was changed, only who may write gets to know.
            return fits || checks.Writable() ? Plain : None;
        }

        /// <summary>
        /// The late adoption (contract §6.9). True if the field state was written and now
        /// belongs to the plain text.
        /// </summary>
        private static bool CatchUp(RequestContext request, FieldChecks checks, TextRow found, TextRow fieldState)
        {
            HostRecord record = checks.Record;
            if (fieldState != null && Fits(fieldState, record))
            {
                return false;
            }

            bool empty = record.PlainText.Length == 0;
            if (empty && fieldState != null && (Adoption.HasMarkdown(fieldState) || Adoption.NamesPeople(fieldState)))
            {
                // What was deleted from the field does not stay behind as a copy, nor who it named.
                Episodes.Close(request, Adoption.WriteFieldState(
                    request,
                    found,
                    null,
                    PlainText.Hash(string.Empty),
                    Directory.Empty,
                    TextRules.RulesVersion,
                    TextKeys.IdText(request.Rows.SystemUserId)));
                return true;
            }

            string hash = PlainText.Hash(record.PlainText);
            string beginning = TextKeys.DraftsOfField(request.Table, request.RecordId, request.Field);
            IReadOnlyList<TextRow> drafts = request.Rows.Query(new RowQuery
            {
                KeyPattern = TextKeys.BeginsWithPattern(beginning),
                GenuineFor = request.Rows.SystemUserId,
                PlainHash = hash,
                ExpiresAfter = request.Now,
                Order = RowOrder.SavedOnDescending,
                Most = SearchSpecs.DraftsOfField.Most,
                Columns = Columns(Adoption.DraftColumns),
            });

            // The most recently saved one that satisfies the rule. Older ones are not looked at.
            foreach (TextRow draft in drafts)
            {
                if (!TextKeys.BeginsWith(draft.Key, beginning)
                    || !IsOwnAndLive(request, draft)
                    || !Adoption.HashMatches(draft, record))
                {
                    continue;
                }

                if (Adoption.EditorMay(checks, draft, fieldState)
                    && Adoption.VersionCurrent(draft, fieldState, record))
                {
                    Adoption.Adopt(request, found, draft);
                    return true;
                }
            }

            // Step 4 is for a record that has neither a field state nor a hit (§6.9 no. 4).
            // A hit is a draft that was adopted just now. One the rule did not let through
            // is none: a draft whose editor has no right to the record would otherwise hold
            // back the formatting of the record's creator.
            if (fieldState != null || empty)
            {
                return false;
            }

            // Only the creator of the record can satisfy possibility (c).
            string creator = TextKeys.IdText(record.CreatedBy);
            string unboundBeginning = TextKeys.UnboundDraftsOfUserAndTable(creator, request.Table);
            IReadOnlyList<TextRow> unbound = request.Rows.Query(new RowQuery
            {
                KeyPattern = TextKeys.BeginsWithPattern(unboundBeginning),
                GenuineFor = request.Rows.SystemUserId,
                SourceField = request.Field,
                PlainHash = hash,
                ExpiresAfter = request.Now,
                Most = SearchSpecs.UnboundDraftsOfCreator.Most,
                Columns = Columns(Adoption.DraftColumns),
            });

            // Exactly one. A second hit only shows that there is more than one.
            if (unbound.Count != 1)
            {
                return false;
            }

            TextRow only = unbound[0];
            if (TextKeys.BeginsWith(only.Key, unboundBeginning)
                && IsOwnAndLive(request, only)
                && string.Equals(only.Values.Text(TextColumns.SourceField), request.Field, StringComparison.Ordinal)
                && Adoption.HashMatches(only, record)
                && Adoption.CreatorMay(record, only, null))
            {
                Adoption.Adopt(request, found, only);
                return true;
            }

            return false;
        }

        private static bool IsOwnAndLive(RequestContext request, TextRow row)
        {
            return row.IsGenuine(request.Rows.SystemUserId) && !row.IsExpired(request.Now);
        }

        private static IReadOnlyList<string> Columns(string[] columns)
        {
            var all = new List<string> { TextColumns.Key };
            all.AddRange(columns);
            return all;
        }

        private static bool Fits(TextRow fieldState, HostRecord record)
        {
            return PlainText.HashFits(fieldState.Values.Text(TextColumns.PlainHash), record.PlainText);
        }

        private static DateTime? StaleSince(TextRow fieldState)
        {
            return fieldState.Values.Time(TextColumns.StaleSince);
        }

        /// <summary>Writes only the mark, and only if the row is unchanged since it was read.</summary>
        private static void MarkStale(RequestContext request, TextRow fieldState, DateTime? since)
        {
            request.Services.Rows.Update(
                fieldState.Id,
                new RowValues().Set(TextColumns.StaleSince, since.HasValue ? (object)since.Value : null),
                fieldState.VersionForWrite());
        }

        /// <summary>The sequence number of the caller's own draft for the field that is not expired, or 0.</summary>
        private static int DraftSequence(RequestContext request)
        {
            TextRow draft = Adoption.Live(request, request.Rows.Find(
                TextKeys.Draft(request.Table, request.RecordId, request.Field, request.Caller),
                TextColumns.Sequence,
                TextColumns.ExpiresOn));
            return draft == null ? 0 : draft.Values.Number(TextColumns.Sequence) ?? 0;
        }
    }
}
