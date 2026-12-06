#include "runtime.h"

typedef struct { TscError _base; int32_t status; } HttpErr;
static HttpErr HttpErr_new(String msg, int32_t status) { HttpErr s = {0}; s._base.message = msg; tsc_string_retain(s._base.message); s.status = status; return s; }

typedef struct { TscError _base; String url; } NetErr;
static NetErr NetErr_new(String msg, String url) { NetErr s = {0}; s._base.message = msg; tsc_string_retain(s._base.message); s.url = url; tsc_string_retain(s.url); return s; }

void _tsc_main(void) {
    TscError _caught_0_0 = {0};
    const int32_t c = 1;
    if (c == 0) {
        HttpErr _up_1 = HttpErr_new(STR_LIT("bad"), 404);
        _caught_0_0 = _up_1._base;
        goto _catch_0_0;
    }
    NetErr _up_2 = NetErr_new(STR_LIT("http://x"), (String){0});
    tsc_string_release(_up_2.url);
    _caught_0_0 = _up_2._base;
    goto _catch_0_0;
    _catch_0_0:;
    tsc_out_string(_caught_0_0.message);
    tsc_out_ch('\n');
    tsc_string_release(_caught_0_0.message);
    goto _catch_end_0;
    _catch_end_0:;
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
