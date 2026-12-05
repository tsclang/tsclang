#include "runtime.h"

typedef struct { TscError _base; } ErrVar;
static ErrVar ErrVar_new(String msg) { ErrVar s = {0}; s._base.message = msg; tsc_string_retain(s._base.message); return s; }

static void ErrVar_free(ErrVar *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
}

void build_string(String m) {
    ErrVar e = ErrVar_new(m);
    (void)printf("live=%u\n", (unsigned)tsc_debug_live_strings());
    tsc_out_string(e._base.message);
    tsc_out_ch('\n');
    ErrVar_free(&e);
}

int main(void) {
    TSC_INIT();
    String src = tsc_string_concat(STR_LIT("pr"), STR_LIT("obe"));
    build_string(src);
    (void)printf("after=%u src=%s\n", (unsigned)tsc_debug_live_strings(), src.data);
    tsc_string_release(src);
    return 0;
}
