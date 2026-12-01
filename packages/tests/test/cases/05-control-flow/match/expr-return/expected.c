#include "runtime.h"

String grade_i32(int32_t score) {
    String _match_0 = {0};
    if (score == 10) { _match_0 = STR_LIT("perfect"); }
    else if (score == 5) { _match_0 = STR_LIT("average"); }
    else { _match_0 = STR_LIT("other"); }
    return _match_0;
}

int main(void) {
    TSC_INIT();
    tsc_out_string(grade_i32(10));
    tsc_out_ch('\n');
    tsc_out_string(grade_i32(5));
    tsc_out_ch('\n');
    tsc_out_string(grade_i32(3));
    tsc_out_ch('\n');
    return 0;
}
