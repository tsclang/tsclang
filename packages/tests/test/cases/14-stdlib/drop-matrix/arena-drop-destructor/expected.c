#include "runtime.h"

typedef struct { String label; } Tagged;

static Tagged Tagged_new(String s) {
    Tagged self = {0};
    { String _tsc_tmp = s; tsc_string_retain(_tsc_tmp); tsc_string_release(self.label); self.label = _tsc_tmp; }
    return self;
}

static void Tagged_free(Tagged *self) {
    if (!self) return;
    tsc_string_release(self->label);
}

void churn_mut_Arena(Arena *buf) {
    String _arg_0 = tsc_string_concat(STR_LIT("al"), STR_LIT("pha"));
    Tagged *_arenaobj_1 = (Tagged *)tsc_arena_alloc(buf, sizeof(Tagged));
    *_arenaobj_1 = Tagged_new(_arg_0);
    Tagged *t = _arenaobj_1;
    tsc_string_release(_arg_0);
    tsc_out_string(t->label);
    tsc_out_ch('\n');
    if (t != NULL) { Tagged_free(t); }
    t = NULL;
    String _arg_2 = tsc_string_concat(STR_LIT("be"), STR_LIT("ta"));
    Tagged *_arenaobj_3 = (Tagged *)tsc_arena_alloc(buf, sizeof(Tagged));
    *_arenaobj_3 = Tagged_new(_arg_2);
    Tagged *u = _arenaobj_3;
    tsc_string_release(_arg_2);
    tsc_out_string(u->label);
    tsc_out_ch('\n');
    if (u != NULL) { Tagged_free(u); }
}

void _tsc_main(void) {
    Arena buf = tsc_arena_new(1024);
    churn_mut_Arena(&buf);
    (void)printf("strings=%u\n", (unsigned)tsc_debug_live_strings());
    tsc_out_bool(tsc_arena_used(&buf) > 0);
    tsc_out_ch('\n');
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
