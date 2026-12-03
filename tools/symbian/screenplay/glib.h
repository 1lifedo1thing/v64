/* SPDX-License-Identifier: GPL-2.0-or-later */
#ifndef SCREENPLAY_GLIB_H
#define SCREENPLAY_GLIB_H

/* The GL server uses only hash tables, strings and allocating helpers. */
#include <stdarg.h>
#include <inttypes.h>
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>

typedef unsigned guint;
typedef size_t gsize;
typedef unsigned char guint8;
typedef uint64_t guint64;
typedef char gchar;
typedef int gboolean;
typedef void *gpointer;
typedef const void *gconstpointer;
typedef void (*GDestroyNotify)(gpointer);
typedef guint (*GHashFunc)(gconstpointer);
typedef gboolean (*GEqualFunc)(gconstpointer, gconstpointer);
typedef void (*GHFunc)(gpointer, gpointer, gpointer);
typedef gboolean (*GHRFunc)(gpointer, gpointer, gpointer);
typedef char **GStrv;

#define TRUE 1
#define FALSE 0
#define g_new(T, n) ((T *)g_malloc((n) * sizeof(T)))
#define g_new0(T, n) ((T *)g_malloc0((n) * sizeof(T)))
#define g_try_malloc malloc
#define g_try_realloc realloc
#define g_free free
#define g_strdup strdup
#define g_strndup strndup
#define GINT_TO_POINTER(x) ((gpointer)(intptr_t)(x))
#define GUINT_TO_POINTER(x) ((gpointer)(uintptr_t)(x))
#define GPOINTER_TO_UINT(x) ((guint)(uintptr_t)(x))
#define G_N_ELEMENTS(array) (sizeof(array) / sizeof((array)[0]))
#define g_autofree __attribute__((cleanup(screenplay_free_string)))
#define g_auto(T) __attribute__((cleanup(screenplay_free_##T))) T

static inline void *g_malloc(size_t length) { return malloc(length); }
static inline void *g_malloc0(size_t length) { return calloc(1, length); }
static inline void *g_try_malloc0(size_t length) { return calloc(1, length); }
static inline void *g_memdup2(const void *bytes, size_t size)
{
    void *result = g_malloc(size);
    return result ? memcpy(result, bytes, size) : NULL;
}
static inline void screenplay_free_string(void *ptr) { free(*(void **)ptr); }

typedef struct ScreenPlayHashEntry {
    struct ScreenPlayHashEntry *next;
    gpointer key, value;
    guint hash;
} ScreenPlayHashEntry;

typedef struct {
    ScreenPlayHashEntry **buckets;
    size_t capacity, size;
    GHashFunc hash;
    GEqualFunc equal;
    GDestroyNotify free_key, free_value;
} GHashTable;

typedef struct {
    GHashTable *table;
    size_t bucket;
    ScreenPlayHashEntry *entry;
} GHashTableIter;

static guint g_direct_hash(gconstpointer key) { return (guint)(uintptr_t)key; }
static gboolean g_direct_equal(gconstpointer a, gconstpointer b) { return a == b; }
static guint g_int64_hash(gconstpointer key)
{
    uint64_t value = *(const uint64_t *)key;
    return (guint)(value ^ value >> 32);
}
static gboolean g_int64_equal(gconstpointer a, gconstpointer b) { return *(const uint64_t *)a == *(const uint64_t *)b; }
static guint g_str_hash(gconstpointer key)
{
    guint hash = 5381;
    for(const unsigned char *str = key; *str; str++) hash = hash * 33 + *str;
    return hash;
}
static gboolean g_str_equal(gconstpointer a, gconstpointer b) { return strcmp(a, b) == 0; }

static GHashTable *g_hash_table_new_full(GHashFunc hash, GEqualFunc equal, GDestroyNotify key, GDestroyNotify value)
{
    GHashTable *table = g_new0(GHashTable, 1);
    table->capacity = 16;
    table->buckets = g_new0(ScreenPlayHashEntry *, table->capacity);
    table->hash = hash ? hash : g_direct_hash;
    table->equal = equal ? equal : g_direct_equal;
    table->free_key = key;
    table->free_value = value;
    return table;
}

static GHashTable *g_hash_table_new(GHashFunc hash, GEqualFunc equal)
{
    return g_hash_table_new_full(hash, equal, NULL, NULL);
}

static ScreenPlayHashEntry **lookup_entry(GHashTable *table, gconstpointer key, guint hash)
{
    ScreenPlayHashEntry **slot = &table->buckets[hash & (table->capacity - 1)];
    while(*slot && ((*slot)->hash != hash || !table->equal((*slot)->key, key))) slot = &(*slot)->next;
    return slot;
}

static gpointer g_hash_table_lookup(GHashTable *table, gconstpointer key)
{
    ScreenPlayHashEntry *entry = *lookup_entry(table, key, table->hash(key));
    return entry ? entry->value : NULL;
}

static void resize_table(GHashTable *table)
{
    const size_t previous = table->capacity;
    ScreenPlayHashEntry **old = table->buckets;
    table->capacity *= 2;
    table->buckets = g_new0(ScreenPlayHashEntry *, table->capacity);
    for(size_t i = 0; i < previous; i++)
    {
        for(ScreenPlayHashEntry *entry = old[i]; entry;)
        {
            ScreenPlayHashEntry *next = entry->next;
            const guint index = entry->hash & (table->capacity - 1);
            entry->next = table->buckets[index];
            table->buckets[index] = entry;
            entry = next;
        }
    }
    g_free(old);
}

static void g_hash_table_insert(GHashTable *table, gpointer key, gpointer value)
{
    if(table->size >= table->capacity) resize_table(table);
    const guint hash = table->hash(key);
    ScreenPlayHashEntry **slot = lookup_entry(table, key, hash);
    if(*slot)
    {
        if(table->free_key) table->free_key(key);
        if(table->free_value) table->free_value((*slot)->value);
        (*slot)->value = value;
    }
    else
    {
        ScreenPlayHashEntry *entry = g_new0(ScreenPlayHashEntry, 1);
        entry->key = key;
        entry->value = value;
        entry->hash = hash;
        *slot = entry;
        table->size++;
    }
}

static void remove_entry(GHashTable *table, ScreenPlayHashEntry **slot)
{
    ScreenPlayHashEntry *entry = *slot;
    *slot = entry->next;
    if(table->free_key) table->free_key(entry->key);
    if(table->free_value) table->free_value(entry->value);
    g_free(entry);
    table->size--;
}

static gboolean g_hash_table_remove(GHashTable *table, gconstpointer key)
{
    ScreenPlayHashEntry **slot = lookup_entry(table, key, table->hash(key));
    if(!*slot) return FALSE;
    remove_entry(table, slot);
    return TRUE;
}

static guint g_hash_table_size(GHashTable *table) { return table->size; }

static void g_hash_table_remove_all(GHashTable *table)
{
    for(size_t i = 0; i < table->capacity; i++)
        while(table->buckets[i]) remove_entry(table, &table->buckets[i]);
}

static void g_hash_table_destroy(GHashTable *table)
{
    g_hash_table_remove_all(table);
    g_free(table->buckets);
    g_free(table);
}

static void g_hash_table_foreach(GHashTable *table, GHFunc visit, gpointer context)
{
    for(size_t i = 0; i < table->capacity; i++)
        for(ScreenPlayHashEntry *entry = table->buckets[i]; entry; entry = entry->next)
            visit(entry->key, entry->value, context);
}

static void g_hash_table_foreach_remove(GHashTable *table, GHRFunc visit, gpointer context)
{
    for(size_t i = 0; i < table->capacity; i++)
    {
        ScreenPlayHashEntry **slot = &table->buckets[i];
        while(*slot)
        {
            if(visit((*slot)->key, (*slot)->value, context)) remove_entry(table, slot);
            else slot = &(*slot)->next;
        }
    }
}

static void g_hash_table_iter_init(GHashTableIter *iter, GHashTable *table)
{
    *iter = (GHashTableIter){ .table = table };
}

static gboolean g_hash_table_iter_next(GHashTableIter *iter, gpointer *key, gpointer *value)
{
    if(iter->entry) iter->entry = iter->entry->next;
    while(!iter->entry && iter->bucket < iter->table->capacity) iter->entry = iter->table->buckets[iter->bucket++];
    if(!iter->entry) return FALSE;
    if(key) *key = iter->entry->key;
    if(value) *value = iter->entry->value;
    return TRUE;
}

typedef struct { char *str; size_t len; } GString;

static void g_string_append_len(GString *str, const char *add, ptrdiff_t length)
{
    size_t size = length < 0 ? strlen(add) : (size_t)length;
    str->str = realloc(str->str, str->len + size + 1);
    memcpy(str->str + str->len, add, size);
    str->len += size;
    str->str[str->len] = '\0';
}

static void g_string_append(GString *str, const char *add) { g_string_append_len(str, add, -1); }

static char *g_strdup_printf(const char *format, ...)
{
    va_list args;
    char *out;
    va_start(args, format);
    if(vasprintf(&out, format, args) < 0) out = NULL;
    va_end(args);
    return out;
}

static void string_vprintf(GString *str, const char *format, va_list args)
{
    char *out;
    if(vasprintf(&out, format, args) < 0) return;
    g_string_append(str, out);
    g_free(out);
}

static void g_string_printf(GString *str, const char *fmt, ...)
{
    str->len = 0;
    va_list args;
    va_start(args, fmt);
    string_vprintf(str, fmt, args);
    va_end(args);
}

static void g_string_append_printf(GString *str, const char *fmt, ...)
{
    va_list args;
    va_start(args, fmt);
    string_vprintf(str, fmt, args);
    va_end(args);
}

static GString *g_string_new(const char *value)
{
    GString *str = g_new0(GString, 1);
    g_string_append(str, value ? value : "");
    return str;
}

static char *g_string_free(GString *str, gboolean free_segment)
{
    char *value = str->str;
    g_free(str);
    if(!free_segment) return value;
    g_free(value);
    return NULL;
}

static GStrv g_strsplit(const char *str, const char *delimiter, int limit)
{
    GStrv split = NULL;
    size_t count = 0;
    while(*str)
    {
        const char *end = limit <= 0 || count + 1 < (size_t)limit ? strstr(str, delimiter) : NULL;
        split = realloc(split, (count + 2) * sizeof(*split));
        split[count++] = end ? g_strndup(str, end - str) : g_strdup(str);
        if(!end) break;
        str = end + strlen(delimiter);
    }
    if(!split) split = g_new(char *, 1);
    split[count] = NULL;
    return split;
}

static void screenplay_free_GStrv(GStrv *str)
{
    if(!*str) return;
    for(char **part = *str; *part; part++) g_free(*part);
    g_free(*str);
}

static gboolean g_file_get_contents(const char *name, char **out, gsize *size, void *error)
{
    (void)error;
    FILE *file = fopen(name, "rb");
    if(!file) return FALSE;
    fseek(file, 0, SEEK_END);
    const long length = ftell(file);
    fseek(file, 0, SEEK_SET);
    if(length < 0) { fclose(file); return FALSE; }
    char *bytes = g_malloc(length + 1);
    bool ok = bytes && fread(bytes, 1, length, file) == (size_t)length;
    fclose(file);
    if(!ok) { g_free(bytes); return FALSE; }
    bytes[length] = '\0';
    *out = bytes;
    if(size) *size = length;
    return TRUE;
}

#define g_setenv(n, v, overwrite) (setenv(n, v, overwrite) == 0)
#define g_mkdir_with_parents(path, mode) mkdir(path, mode)
#endif
