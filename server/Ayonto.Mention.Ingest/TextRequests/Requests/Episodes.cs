using System;
using System.Collections.Generic;

namespace Ayonto.Mention.Ingest.TextRequests
{
    /// <summary>The episodes of the mentions of one field (contract §8.2, §10).</summary>
    internal static class Episodes
    {
        private static readonly string[] Columns =
        {
            TextColumns.Key,
            TextColumns.RecipientUserId,
            TextColumns.DeliveryRequestedOn,
            TextColumns.ShareStatus,
            TextColumns.InAppStatus,
            TextColumns.EmailStatus,
            TextColumns.TeamsStatus,
        };

        /// <summary>What a registration asks the valid version for.</summary>
        private static readonly string[] VersionColumns =
        {
            TextColumns.ActorUserId,
            TextColumns.SavedOn,
            TextColumns.Data,
        };

        /// <summary>
        /// The open mentions of the field, by key: that is the order they are written in
        /// (§6.10), and it says which ones come if there are more than `openMentionsSeen`.
        /// </summary>
        public static List<TextRow> Open(RequestContext request)
        {
            string beginning = TextKeys.MentionsOfField(request.Table, request.RecordId, request.Field);
            var open = new List<TextRow>();
            foreach (TextRow mention in request.Rows.Query(new RowQuery
            {
                KeyPattern = TextKeys.BeginsWithPattern(beginning),
                GenuineFor = request.Rows.SystemUserId,
                EpisodeOpen = true,
                Order = RowOrder.KeyAscending,
                Most = SearchSpecs.OpenMentionsOfField.Most,
                Columns = Columns,
            }))
            {
                if (TextKeys.BeginsWith(mention.Key, beginning) && mention.IsGenuine(request.Rows.SystemUserId))
                {
                    open.Add(mention);
                }
            }

            return open;
        }

        /// <summary>
        /// Closes the episodes an adoption ends. A person the new version does not name was
        /// taken out of the text if the replaced version named them. If that one did not
        /// either, the control may have registered them before the form was saved: their
        /// episode ends only once every draft that could name them is dead.
        ///
        /// Mentions are the last rows a request writes (§6.10), so the caller closes after
        /// its drafts. A mention changed in the meantime, by its delivery for example, is
        /// the expected conflict.
        /// </summary>
        public static void Close(RequestContext request, AdoptedVersion adopted)
        {
            DateTime unlisted = request.Now.AddHours(-TextLimits.UnlistedMentionHours);
            foreach (TextRow mention in Open(request))
            {
                string person = mention.Values.Text(TextColumns.RecipientUserId);
                DateTime? requestedOn = mention.Values.Time(TextColumns.DeliveryRequestedOn);
                bool ends = !adopted.Names.Contains(person)
                    && (adopted.ReplacedNames.Contains(person) || (requestedOn.HasValue && requestedOn.Value < unlisted));
                if (!ends)
                {
                    continue;
                }

                // What went out stays as it is, and so does a share that was given.
                var changes = new RowValues().Set(TextColumns.EpisodeOpen, false);
                foreach (KeyValuePair<string, string> channel in DeliverySpecs.StatusColumns)
                {
                    bool share = string.Equals(channel.Key, DeliverySpecs.Share, StringComparison.Ordinal);
                    if (mention.Values.Number(channel.Value) == (share ? ShareStatuses.Pending : ChannelStatuses.Pending))
                    {
                        changes[channel.Value] = share ? ShareStatuses.None : ChannelStatuses.Skipped;
                    }
                }

                request.Services.Rows.Update(mention.Id, changes, mention.VersionForWrite());
            }
        }

        /// <summary>
        /// Whether an open episode is over although no adoption closed it (contract §10.1).
        /// Asked when the person is registered again. They are not in the valid version, and
        /// either it was written after the registration by the one who registered them, who
        /// then took them out before saving, or the registration is older than any draft that
        /// could still name them. A field without a version names nobody: there only the age
        /// tells.
        ///
        /// An adoption cannot decide the first of the two. The control may register somebody
        /// while the draft of the text before is still on its way: that version does not name
        /// them either, but they stand in the form, and the next one does. To close here would
        /// drop what is yet to be sent. Asked later, the version says what became of it.
        /// </summary>
        public static bool IsOver(RequestContext request, TextRow mention)
        {
            TextRow version = request.Rows.Genuine(request.Rows.Find(
                TextKeys.FieldState(request.Table, request.RecordId, request.Field),
                VersionColumns));
            DateTime? requestedOn = mention.Values.Time(TextColumns.DeliveryRequestedOn);
            if (version != null)
            {
                if (Directory.People(version.Values.Text(TextColumns.Data))
                    .Contains(mention.Values.Text(TextColumns.RecipientUserId)))
                {
                    return false;
                }

                bool byWhoRegistered = string.Equals(
                    version.Values.Text(TextColumns.ActorUserId),
                    mention.Values.Text(TextColumns.ActorUserId),
                    StringComparison.Ordinal);
                if (byWhoRegistered && version.Values.Time(TextColumns.SavedOn) > requestedOn)
                {
                    return true;
                }
            }

            return requestedOn < request.Now.AddHours(-TextLimits.UnlistedMentionHours);
        }

        /// <summary>
        /// Ends an episode that is over, for the next one. Nothing but the mark: what is still
        /// to be sent for it is sent.
        /// </summary>
        public static void End(RequestContext request, TextRow mention)
        {
            request.Services.Rows.Update(
                mention.Id,
                new RowValues().Set(TextColumns.EpisodeOpen, false),
                mention.VersionForWrite());
        }
    }

    /// <summary>A version that was just written: its number, and whom it and the one it replaced name.</summary>
    internal sealed class AdoptedVersion
    {
        public AdoptedVersion(int number, HashSet<string> replacedNames, HashSet<string> names)
        {
            Number = number;
            ReplacedNames = replacedNames;
            Names = names;
        }

        public int Number { get; }

        /// <summary>The user ids in the directory of the replaced version. Without one nobody.</summary>
        public HashSet<string> ReplacedNames { get; }

        public HashSet<string> Names { get; }
    }
}
