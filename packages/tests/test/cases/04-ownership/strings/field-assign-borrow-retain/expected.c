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
    String _arg_0 = tsc_string_concat(STR_LIT("one"), STR_LIT("!"));
    Tag t1 = Tag_new(_arg_0);
    tsc_string_release(_arg_0);
    String _arg_1 = tsc_string_concat(STR_LIT("two"), STR_LIT("!"));
    Tag t2 = Tag_new(_arg_1);
    tsc_string_release(_arg_1);
    { String _tsc_tmp = t1.name; tsc_string_retain(_tsc_tmp); tsc_string_release(t2.name); t2.name = _tsc_tmp; }
    tsc_out_string(t1.name);
    tsc_out_ch('\n');
    tsc_out_string(t2.name);
    tsc_out_ch('\n');
    Tag_free(&t2);
    Tag_free(&t1);
}

int main(void) {
    TSC_INIT();
    use();
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_strings());
    return 0;
}
