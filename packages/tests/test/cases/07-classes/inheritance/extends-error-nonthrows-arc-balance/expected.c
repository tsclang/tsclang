#include "runtime.h"

typedef struct { TscError _base; } SessionErr;

static SessionErr SessionErr_new(String msg) {
    SessionErr self = {0};
    self._base.message = tsc_string_concat(msg, STR_LIT("-tail"));
    return self;
}

static void SessionErr_free(SessionErr *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
}

void make(void) {
    SessionErr e = SessionErr_new(STR_LIT("boom"));
    tsc_out_string(e._base.message);
    tsc_out_ch('\n');
    SessionErr_free(&e);
}

int main(void) {
    TSC_INIT();
    (void)printf("before=%u\n", (unsigned)tsc_debug_live_strings());
    make();
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_strings());
    return 0;
}
