#include "runtime.h"

typedef struct { TscError _base; } ErrClass;
static ErrClass ErrClass_new(String msg) { ErrClass s = {0}; s._base.message = msg; tsc_string_retain(s._base.message); return s; }

static void ErrClass_free(ErrClass *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
}

void probe(void) {
    String _arg_0 = tsc_string_concat(STR_LIT("a"), STR_LIT("b"));
    ErrClass e = ErrClass_new(_arg_0);
    tsc_string_release(_arg_0);
    (void)printf("live=%u\n", (unsigned)tsc_debug_live_strings());
    tsc_out_string(e._base.message);
    tsc_out_ch('\n');
    ErrClass_free(&e);
}

int main(void) {
    TSC_INIT();
    (void)printf("before=%u\n", (unsigned)tsc_debug_live_strings());
    probe();
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_strings());
    return 0;
}
