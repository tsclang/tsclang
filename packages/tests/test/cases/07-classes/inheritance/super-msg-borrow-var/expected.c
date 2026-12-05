#include "runtime.h"

typedef struct { TscError _base; } SessionErr;

static SessionErr SessionErr_new(String msg) {
    SessionErr self = {0};
    (self._base.message = msg, tsc_string_retain(self._base.message));
    return self;
}

static void SessionErr_free(SessionErr *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
}

void make_string(String m) {
    SessionErr e = SessionErr_new(m);
    tsc_out_string(e._base.message);
    tsc_out_ch('\n');
    SessionErr_free(&e);
}

int main(void) {
    TSC_INIT();
    String hv = tsc_string_concat(STR_LIT("x"), STR_LIT("y"));
    make_string(hv);
    (void)printf("after=%u hv=%s\n", (unsigned)tsc_debug_live_strings(), hv.data);
    tsc_string_release(hv);
    return 0;
}
