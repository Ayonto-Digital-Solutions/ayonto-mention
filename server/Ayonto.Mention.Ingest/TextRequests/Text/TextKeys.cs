using System;
using System.Globalization;

namespace Ayonto.Mention.Ingest.TextRequests
{
    /// <summary>
    /// The keys of the rows and the forms of the values they are made of (contract §3, §5).
    ///
    /// A key is built only from values that passed these form checks, so it holds nothing
    /// but the key alphabet and `|` separates its parts unambiguously.
    /// </summary>
    public static class TextKeys
    {
        public const int IdLength = 36;
        public const int HashLength = 64;
        public const int NameMaxLength = 128;

        /// <summary>A logical table or column name: `^[a-z][a-z0-9_]{0,127}$`.</summary>
        public static bool IsName(string value)
        {
            if (string.IsNullOrEmpty(value) || value.Length > NameMaxLength)
            {
                return false;
            }

            if (value[0] < 'a' || value[0] > 'z')
            {
                return false;
            }

            foreach (char unit in value)
            {
                bool allowed = (unit >= 'a' && unit <= 'z') || (unit >= '0' && unit <= '9') || unit == '_';
                if (!allowed)
                {
                    return false;
                }
            }

            return true;
        }

        /// <summary>An id: a UUID in lowercase with hyphens and without braces, 36 characters.</summary>
        public static bool IsId(string value)
        {
            if (value == null || value.Length != IdLength)
            {
                return false;
            }

            for (int index = 0; index < value.Length; index++)
            {
                char unit = value[index];
                bool hyphenPlace = index == 8 || index == 13 || index == 18 || index == 23;
                if (hyphenPlace)
                {
                    if (unit != '-')
                    {
                        return false;
                    }
                }
                else if (!IsLowerHex(unit))
                {
                    return false;
                }
            }

            return true;
        }

        /// <summary>A hash: 64 hex characters in lowercase.</summary>
        public static bool IsHash(string value)
        {
            if (value == null || value.Length != HashLength)
            {
                return false;
            }

            foreach (char unit in value)
            {
                if (!IsLowerHex(unit))
                {
                    return false;
                }
            }

            return true;
        }

        /// <summary>An id the way every key and column writes it.</summary>
        public static string IdText(Guid value)
        {
            return value.ToString("D", CultureInfo.InvariantCulture).ToLowerInvariant();
        }

        public static bool TryReadId(string text, out Guid value)
        {
            value = Guid.Empty;
            return IsId(text) && Guid.TryParseExact(text, "D", out value);
        }

        public static string Settings(string table, string field)
        {
            return "s|" + table + "|" + field;
        }

        public static string FieldState(string table, string recordId, string field)
        {
            return "f|" + table + "|" + recordId + "|" + field;
        }

        public static string Draft(string table, string recordId, string field, string userId)
        {
            return DraftsOfField(table, recordId, field) + userId;
        }

        public static string UnboundDraft(string userId, string table, string draftId, string field)
        {
            return UnboundDraftsOfUserAndTable(userId, table) + draftId + "|" + field;
        }

        public static string Request(string requestId)
        {
            return "r|" + requestId;
        }

        /// <summary>The usage row of one user for one day, the day in UTC.</summary>
        public static string Usage(string userId, DateTime now)
        {
            return "u|" + userId + "|" + now.ToString("yyyyMMdd", CultureInfo.InvariantCulture);
        }

        /// <summary>The mention of one person in one field, for one episode.</summary>
        public static string Mention(string table, string recordId, string field, string recipientUserId, int episode)
        {
            return MentionsOfRecipient(table, recordId, field, recipientUserId)
                + episode.ToString(CultureInfo.InvariantCulture);
        }

        /// <summary>Beginning of the keys of all episodes of one person in one field.</summary>
        public static string MentionsOfRecipient(string table, string recordId, string field, string recipientUserId)
        {
            return MentionsOfField(table, recordId, field) + recipientUserId + "|";
        }

        /// <summary>Beginning of the keys of all mentions in one field of one record.</summary>
        public static string MentionsOfField(string table, string recordId, string field)
        {
            return MentionsOfRecord(table, recordId) + field + "|";
        }

        /// <summary>Beginning of the keys of all mentions on one record, in whichever column.</summary>
        public static string MentionsOfRecord(string table, string recordId)
        {
            return "m|" + table + "|" + recordId + "|";
        }

        /// <summary>Beginning of the keys of all drafts of one field of one record.</summary>
        public static string DraftsOfField(string table, string recordId, string field)
        {
            return "d|" + table + "|" + recordId + "|" + field + "|";
        }

        /// <summary>Beginning of the keys of one user's drafts for records of one table that are not saved yet.</summary>
        public static string UnboundDraftsOfUserAndTable(string userId, string table)
        {
            return UnboundDraftsOfUser(userId) + table + "|";
        }

        /// <summary>Beginning of the keys of all of one user's drafts for records that are not saved yet.</summary>
        public static string UnboundDraftsOfUser(string userId)
        {
            return "dn|" + userId + "|";
        }

        /// <summary>Beginning of every key of one key range, e.g. `dn|` for the range `dn`.</summary>
        public static string Range(string rangePrefix)
        {
            return rangePrefix + "|";
        }

        /// <summary>
        /// The search pattern for "the key begins with". Of the key alphabet only `_` means
        /// something in a pattern, so it is written as `[_]`. Every hit is still compared
        /// character by character (<see cref="BeginsWith"/>): the pattern is the access path,
        /// not the proof.
        /// </summary>
        public static string BeginsWithPattern(string keyBeginning)
        {
            return keyBeginning.Replace("_", "[_]") + "%";
        }

        public static bool BeginsWith(string key, string keyBeginning)
        {
            return key != null && key.StartsWith(keyBeginning, StringComparison.Ordinal);
        }

        /// <summary>The same without regard to case, the way the database compares keys.</summary>
        public static bool BeginsWithInAnyCase(string key, string keyBeginning)
        {
            return key != null && key.StartsWith(keyBeginning, StringComparison.OrdinalIgnoreCase);
        }

        private static bool IsLowerHex(char unit)
        {
            return (unit >= '0' && unit <= '9') || (unit >= 'a' && unit <= 'f');
        }
    }
}
