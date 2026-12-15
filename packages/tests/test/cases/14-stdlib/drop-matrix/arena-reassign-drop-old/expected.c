#include "runtime.h"

typedef struct { String label; } Box;

static Box Box_new(String s) {
    Box self = {0};
    { String _tsc_tmp = s; tsc_string_retain(_tsc_tmp); tsc_string_release(self.label); self.label = _tsc_tmp; }
    return self;
}

static void Box_free(Box *self) {
    if (!self) return;
    tsc_string_release(self->label);
}

void _tsc_main(void) {
    Arena buf = tsc_arena_new(1024);
    String _arg_0 = tsc_string_concat(STR_LIT("o"), STR_LIT("ne"));
    Box *_arenaobj_1 = (Box *)tsc_arena_alloc(&buf, sizeof(Box));
    *_arenaobj_1 = Box_new(_arg_0);
    Box *h = _arenaobj_1;
    tsc_string_release(_arg_0);
    String _arg_2 = tsc_string_concat(STR_LIT("tw"), STR_LIT("o"));
    Box *_arenaobj_3 = (Box *)tsc_arena_alloc(&buf, sizeof(Box));
    *_arenaobj_3 = Box_new(_arg_2);
    if (h != NULL) { Box_free(h); }
    h = _arenaobj_3;
    tsc_string_release(_arg_2);
    tsc_out_string(h->label);
    tsc_out_ch('\n');
    (void)printf("strings=%u\n", (unsigned)tsc_debug_live_strings());
    if (h != NULL) { Box_free(h); }
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
