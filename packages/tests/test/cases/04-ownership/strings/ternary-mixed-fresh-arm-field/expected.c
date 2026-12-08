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

void use_bool(bool c) {
    String s = tsc_string_concat(STR_LIT("bo"), STR_LIT("rr"));
    Tag t = Tag_new(STR_LIT("x"));
    { String _tsc_tmp;
      if (c) { _tsc_tmp = tsc_string_concat(STR_LIT("a"), STR_LIT("b")); }
      else { _tsc_tmp = s; tsc_string_retain(_tsc_tmp); }
      tsc_string_release(t.name); t.name = _tsc_tmp; }
    tsc_out_string(t.name);
    tsc_out_ch('\n');
    Tag_free(&t);
    tsc_string_release(s);
}

int main(void) {
    TSC_INIT();
    use_bool(true);
    use_bool(false);
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_strings());
    return 0;
}
