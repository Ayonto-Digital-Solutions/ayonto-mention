using System;
using System.Collections.Generic;

namespace Ayonto.Mention.Ingest.TextRequests
{
    /// <summary>
    /// `mention.register`: registers a person the caller picked in the field (contract
    /// §6.8.6, §10.1). It writes the mention and asks for its delivery; it sends nothing
    /// and shares nothing itself.
    /// </summary>
    internal static class MentionRegister
    {
        private const string Created = "created";
        private const string Duplicate = "duplicate";

        /// <summary>The Read privilege on the table of users.</summary>
        private const string ReadUserPrivilege = "prvReadUser";

        public static RequestOutcome Run(RequestContext request)
        {
            // With the cache: nothing here changes a row because of the host value.
            var checks = new FieldChecks(request);
            string refused = checks.EnabledSupportedReadable(false);
            if (refused != null)
            {
                return RequestOutcome.Rejected(refused);
            }

            if (!checks.Writable())
            {
                return RequestOutcome.Rejected(TextErrors.HostNotWritable);
            }

            ColumnSettings settings = checks.Settings;
            if (!settings.Flag(ColumnSettings.MentionsEnabledPath))
            {
                return RequestOutcome.Rejected(TextErrors.MentionsDisabled);
            }

            string recipient = request.Request.Text(TextColumns.RecipientUserId);
            if (!IsValid(request, recipient))
            {
                return RequestOutcome.Rejected(TextErrors.RecipientInvalid);
            }

            // Whoever is registered already uses up nothing, so this comes before every limit.
            // An open episode can be over: who was never saved in the text was closed by nobody.
            TextRow last = LastEpisode(request, recipient);
            int number = last == null ? 0 : last.Values.Number(TextColumns.Episode) ?? 0;
            TextRow over = last != null && last.Values.Flag(TextColumns.EpisodeOpen) == true ? last : null;
            if (over != null && !Episodes.IsOver(request, over))
            {
                return Done(last.Values.Text(TextColumns.EventId), number, Duplicate);
            }

            if (RegisteredRecently(request, recipient, settings.Number(ColumnSettings.CooldownMinutesPath)))
            {
                return RequestOutcome.Rejected(TextErrors.LimitCooldown);
            }

            // An episode that is over makes room for the one that follows it.
            int others = Episodes.Open(request).FindAll(mention => over == null || mention.Id != over.Id).Count;
            if (others >= settings.Number(ColumnSettings.MaxRecipientsPerFieldPath))
            {
                return RequestOutcome.Rejected(TextErrors.LimitRecipientsField);
            }

            // The last check, because it writes: it locks the caller's usage row.
            UsageRow usage = UsageRow.Lock(request);
            int registered = usage.MentionsOfThisHour;
            if (registered >= settings.Number(ColumnSettings.MaxPerInitiatorPerHourPath))
            {
                return RequestOutcome.Rejected(TextErrors.LimitInitiatorHour);
            }

            usage.SetMentionsOfThisHour(registered + 1);

            // Mentions are written by key (§6.10), and by key the tenth episode comes before the ninth.
            string key = TextKeys.Mention(request.Table, request.RecordId, request.Field, recipient, number + 1);
            bool endsFirst = over != null && string.CompareOrdinal(over.Key, key) < 0;
            if (endsFirst)
            {
                Episodes.End(request, over);
            }

            string eventId = Register(request, checks, recipient, number + 1, key);
            if (over != null && !endsFirst)
            {
                Episodes.End(request, over);
            }

            return Done(eventId, number + 1, Created);
        }

        /// <summary>
        /// The person exists, is active, is a person and not the caller, and the caller may
        /// read them. What the answer leaves open counts against the person: nobody is
        /// notified on the strength of a value nobody saw.
        /// </summary>
        private static bool IsValid(RequestContext request, string recipient)
        {
            Guid recipientId;
            if (!TextKeys.TryReadId(recipient, out recipientId) || recipientId == request.CallerId)
            {
                return false;
            }

            // First the privilege: a query without it is a call that fails and not an empty answer.
            if (!request.Services.Rights.HasPrivilege(request.CallerId, ReadUserPrivilege))
            {
                return false;
            }

            HostUser user = request.Services.Hosts.FindUser(recipientId, request.CallerId);
            return user != null && user.IsActivePerson;
        }

        /// <summary>The newest episode of the person in this field, open or closed.</summary>
        private static TextRow LastEpisode(RequestContext request, string recipient)
        {
            string beginning = TextKeys.MentionsOfRecipient(request.Table, request.RecordId, request.Field, recipient);
            return First(
                request,
                beginning,
                new RowQuery
                {
                    KeyPattern = TextKeys.BeginsWithPattern(beginning),
                    GenuineFor = request.Rows.SystemUserId,
                    Order = RowOrder.EpisodeDescending,
                    Most = SearchSpecs.LastEpisodeOfRecipient.Most,
                    Columns = new[]
                    {
                        TextColumns.Key,
                        TextColumns.Episode,
                        TextColumns.EpisodeOpen,
                        TextColumns.EventId,
                        TextColumns.RecipientUserId,
                        TextColumns.ActorUserId,
                        TextColumns.DeliveryRequestedOn,
                    },
                });
        }

        /// <summary>The person was registered on this record within the cool-down, in whichever column.</summary>
        private static bool RegisteredRecently(RequestContext request, string recipient, int cooldownMinutes)
        {
            if (cooldownMinutes <= 0)
            {
                return false;
            }

            string beginning = TextKeys.MentionsOfRecord(request.Table, request.RecordId);
            return First(
                request,
                beginning,
                new RowQuery
                {
                    KeyPattern = TextKeys.BeginsWithPattern(beginning),
                    GenuineFor = request.Rows.SystemUserId,
                    RecipientUserId = recipient,
                    DeliveryRequestedAfter = request.Now.AddMinutes(-cooldownMinutes),
                    Most = SearchSpecs.RecentMentionsOfRecipient.Most,
                    Columns = new[] { TextColumns.Key },
                }) != null;
        }

        private static TextRow First(RequestContext request, string beginning, RowQuery query)
        {
            foreach (TextRow row in request.Rows.Query(query))
            {
                if (TextKeys.BeginsWith(row.Key, beginning) && row.IsGenuine(request.Rows.SystemUserId))
                {
                    return row;
                }
            }

            return null;
        }

        /// <summary>
        /// Writes the mention: a create with everything but the moment of the request, then
        /// an update with that moment alone. The step of the delivery listens to that column
        /// of an update, and it must not run for a row that is only half there.
        /// </summary>
        private static string Register(RequestContext request, FieldChecks checks, string recipient, int episode, string key)
        {
            string eventId = MentionEventId.Create(request.Table, request.RecordId, request.Field, recipient, episode);
            TextRow found = request.Rows.Find(key);
            if (request.Rows.Genuine(found) != null)
            {
                // It was not there when the last episode was looked for. To write to it now
                // would take over the mention another request has just registered.
                throw new RowConflictException("the episode was registered by another request");
            }

            var values = new RowValues()
                .Set(TextColumns.RecordTable, request.Table)
                .Set(TextColumns.RecordId, request.RecordId)
                .Set(TextColumns.SourceField, request.Field)
                .Set(TextColumns.ActorUserId, request.Caller)
                .Set(TextColumns.RecipientUserId, recipient)
                .Set(TextColumns.EventId, eventId)
                .Set(TextColumns.Episode, episode)
                .Set(TextColumns.EpisodeOpen, true)
                .Set(TextColumns.Data, MentionData.Read(null).Write());
            foreach (KeyValuePair<string, string> channel in DeliverySpecs.StatusColumns)
            {
                bool on = checks.Settings.Flag(ColumnSettings.ChannelEnabledPath(channel.Key));
                values[channel.Value] = string.Equals(channel.Key, DeliverySpecs.Share, StringComparison.Ordinal)
                    ? (!on ? ShareStatuses.None : checks.Shareable() ? ShareStatuses.Pending : ShareStatuses.Denied)
                    : (on ? ChannelStatuses.Pending : ChannelStatuses.Notrequested);
            }

            Guid id = request.Rows.Write(found, RowKinds.Mention, key, values);

            // Without a version: the row came into being in this transaction, nobody else sees it.
            request.Rows.WriteLocked(id, new RowValues().Set(TextColumns.DeliveryRequestedOn, request.Now));
            return eventId;
        }

        private static RequestOutcome Done(string eventId, int episode, string outcome)
        {
            return RequestOutcome.Done(new JsonText()
                .BeginObject()
                .Member("eventId", eventId)
                .Member("episode", episode)
                .Member("outcome", outcome)
                .EndObject()
                .ToString());
        }
    }
}
