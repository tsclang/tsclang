#include "runtime.h"

typedef enum { SE_A = 0, SE_B = 1 } SE;
static const char *SE_strings[] = { "a", "b" };

int main(void) {
    TSC_INIT();
    const String s = STR_LIT_RUNTIME(SE_strings[(int)(SE_A)]);
    String t = STR_LIT("z");
    { String _tsc_tmp = STR_LIT_RUNTIME(SE_strings[(int)(SE_B)]); tsc_string_retain(_tsc_tmp); tsc_string_release(t); t = _tsc_tmp; }
    tsc_out_string(s);
    tsc_out_ch(' ');
    tsc_out_string(t);
    tsc_out_ch('\n');
    tsc_string_release(t);
    tsc_string_release(s);
    return 0;
}
