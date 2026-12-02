#include "runtime.h"

typedef struct { TscError _base; } AppError;
typedef struct { bool ok; union { String value; AppError error; }; } Result_string_AppError;

Result_string_AppError make_string(String tag) {
    return (Result_string_AppError){.ok = true, .value = tsc_string_concat(STR_LIT("built: "), tag)};
}

int main(void) {
    TSC_INIT();
    (void)printf("before=%u\n", (unsigned)tsc_debug_live_strings());
    for (int32_t i = 0; i < 3; i++) {
        String v = STR_LIT("");
        { String _tsc_tmp = make_string(STR_LIT("a.txt")); tsc_string_release(v); v = _tsc_tmp; }
        tsc_out_string(v);
        tsc_out_ch('\n');
        tsc_string_release(v);
    }
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_strings());
    return 0;
}
