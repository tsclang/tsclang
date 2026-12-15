#include "runtime.h"

typedef struct { String label; } Tag;

static Tag Tag_new(String s) {
    Tag self = {0};
    { String _tsc_tmp = s; tsc_string_retain(_tsc_tmp); tsc_string_release(self.label); self.label = _tsc_tmp; }
    return self;
}

static void Tag_free(Tag *self) {
    if (!self) return;
    tsc_string_release(self->label);
}

void _tsc_main(void) {
    Arena buf = tsc_arena_new(512);
    String _arg_0 = tsc_string_concat(STR_LIT("x"), STR_LIT("!"));
    Tag *_arenaobj_1 = (Tag *)tsc_arena_alloc(&buf, sizeof(Tag));
    *_arenaobj_1 = Tag_new(_arg_0);
    Tag *p = _arenaobj_1;
    tsc_string_release(_arg_0);
    if (p != NULL) { Tag_free(p); }
    p = NULL;
    tsc_out_bool(p == NULL);
    tsc_out_ch('\n');
    (void)printf("strings=%u\n", (unsigned)tsc_debug_live_strings());
    if (p != NULL) { Tag_free(p); }
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
