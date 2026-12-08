#include "runtime.h"

typedef struct { String name; } Tag;

static Tag Tag_new(String n) {
    Tag self = {0};
    { String _tsc_tmp = n; tsc_string_retain(_tsc_tmp); tsc_string_release(self.name); self.name = _tsc_tmp; }
    return self;
}

static void Tag_free(Tag *self) {
    if (!self) return;
    tsc_string_release(self->name);
}

void use(void) {
    Tag t = Tag_new(STR_LIT("x"));
    { String _tsc_tmp = tsc_string_concat(STR_LIT("a"), STR_LIT("b")); tsc_string_release(t.name); t.name = _tsc_tmp; }
    tsc_out_string(t.name);
    tsc_out_ch('\n');
    Tag_free(&t);
}

int main(void) {
    TSC_INIT();
    use();
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_strings());
    return 0;
}
