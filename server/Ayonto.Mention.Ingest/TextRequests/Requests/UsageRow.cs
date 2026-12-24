using System;
using Ayonto.Mention.Ingest.Json;

namespace Ayonto.Mention.Ingest.TextRequests
{
    /// <summary>
    /// The caller's usage row of the day (contract §5.8, §9.3), locked. The row is written
    /// before it is read: that write is the lock, and requests of one user that meet here
    /// queue up instead of failing. Whatever a request decides afterwards, the lock write
    /// stays.
    /// </summary>
    internal sealed class UsageRow
    {
        private const string Mentions = "mentions";
        private const string Hour = "hour";
        private const string Count = "count";

        private readonly RequestContext _request;
        private readonly Guid _id;
        private readonly RowValues _values;

        private UsageRow(RequestContext request, Guid id, RowValues values)
        {
            _request = request;
            _id = id;
            _values = values;
        }

        /// <summary>The bytes counted today.</summary>
        public int Size
        {
            get { return _values.Number(TextColumns.Size) ?? 0; }
        }

        /// <summary>
        /// The mentions counted in the current full hour (UTC). A row that names another
        /// hour, none, or something that cannot be read counts from 0.
        /// </summary>
        public int MentionsOfThisHour
        {
            get
            {
                JsonValue data;
                string problem;
                string stored = _values.Text(TextColumns.Data);
                if (string.IsNullOrEmpty(stored) || !JsonReader.TryRead(stored, out data, out problem))
                {
                    return 0;
                }

                JsonValue mentions = data.Member(Mentions);
                JsonValue hourValue = mentions == null ? null : mentions.Member(Hour);
                JsonValue countValue = mentions == null ? null : mentions.Member(Count);
                int hour;
                int count;
                return hourValue != null
                    && countValue != null
                    && hourValue.TryReadInt32(out hour)
                    && countValue.TryReadInt32(out count)
                    && hour == _request.Now.Hour
                    && count > 0
                    ? count
                    : 0;
            }
        }

        public static UsageRow Lock(RequestContext request)
        {
            string key = TextKeys.Usage(request.Caller, request.Now);
            TextRow found = request.Rows.Find(key);
            var created = new RowValues()
                .Set(TextColumns.ActorUserId, request.Caller)
                .Set(TextColumns.Size, 0)
                .Set(TextColumns.SavedOn, request.Now)
                .Set(TextColumns.ExpiresOn, request.Now.Date.AddHours(TextLimits.UsageRowTtlHours));
            Guid id = request.Rows.WriteLocking(
                found,
                RowKinds.Usage,
                key,
                new RowValues().Set(TextColumns.SavedOn, request.Now),
                created);

            TextRow locked = request.Rows.Find(key, TextColumns.Size, TextColumns.Data);
            return new UsageRow(request, id, locked == null ? new RowValues() : locked.Values);
        }

        public void SetSize(int size)
        {
            _request.Rows.WriteLocked(_id, new RowValues()
                .Set(TextColumns.Size, size)
                .Set(TextColumns.SavedOn, _request.Now));
        }

        /// <summary>Sets the number of mentions of the current hour. The bytes of the day stay as they are.</summary>
        public void SetMentionsOfThisHour(int count)
        {
            string data = new JsonText()
                .BeginObject()
                .Name(Mentions)
                .BeginObject()
                .Member(Hour, _request.Now.Hour)
                .Member(Count, count)
                .EndObject()
                .EndObject()
                .ToString();
            _request.Rows.WriteLocked(_id, new RowValues().Set(TextColumns.Data, data));
        }
    }
}
