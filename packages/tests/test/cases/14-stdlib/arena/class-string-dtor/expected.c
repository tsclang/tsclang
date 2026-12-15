#include "runtime.h"

typedef struct { String name; } Named;

static Named Named_new(String n) {
    Named self = {0};
    { String _tsc_tmp = n; tsc_string_retain(_tsc_tmp); tsc_string_release(self.name); self.name = _tsc_tmp; }
    return self;
}

static void Named_free(Named *self) {
    if (!self) return;
    tsc_string_release(self->name);
}

void make_mut_Arena(Arena *buf) {
    String _arg_0 = tsc_string_concat(STR_LIT("hel"), STR_LIT("lo"));
    Named *_arenaobj_1 = (Named *)tsc_arena_alloc(buf, sizeof(Named));
    *_arenaobj_1 = Named_new(_arg_0);
    Named *n = _arenaobj_1;
    tsc_string_release(_arg_0);
    tsc_out_string(n->name);
    tsc_out_ch('\n');
    if (n != NULL) { Named_free(n); }
}

void _tsc_main(void) {
    Arena buf = tsc_arena_new(1024);
    make_mut_Arena(&buf);
    (void)printf("strings=%u\n", (unsigned)tsc_debug_live_strings());
    tsc_out_bool(tsc_arena_used(&buf) > 0);
    tsc_out_ch('\n');
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
