#include "runtime.h"

typedef enum { SE_A = 0, SE_B = 1 } SE;
static const char *SE_strings[] = { "a", "b" };
typedef enum { NE_X = 5 } NE;
static const NE NE_values[] = { NE_X };
static const char *NE_toString(NE v) {
    switch (v) {
        case NE_X: return "X";
        default: return "unknown";
    }
}

int main(void) {
    TSC_INIT();
    String _tsc_cat_0 = STR_LIT_RUNTIME(SE_strings[(int)(SE_A)]);
    String _tsc_cat_1 = tsc_f64_to_string(1);
    tsc_out_string(tsc_string_concat(_tsc_cat_0, _tsc_cat_1));
    tsc_out_ch('\n');
    tsc_string_release(_tsc_cat_0);
    tsc_string_release(_tsc_cat_1);
    String _tsc_cat_2 = tsc_f64_to_string(1);
    String _tsc_cat_3 = STR_LIT_RUNTIME(SE_strings[(int)(SE_B)]);
    tsc_out_string(tsc_string_concat(_tsc_cat_2, _tsc_cat_3));
    tsc_out_ch('\n');
    tsc_string_release(_tsc_cat_2);
    tsc_string_release(_tsc_cat_3);
    String _tsc_cat_4 = STR_LIT_RUNTIME(SE_strings[(int)(SE_A)]);
    String _tmp_5 = tsc_string_concat(STR_LIT("x"), _tsc_cat_4);
    tsc_out_string(_tmp_5);
    tsc_out_ch('\n');
    tsc_string_release(_tsc_cat_4);
    tsc_string_release(_tmp_5);
    tsc_out_f64((double)(NE_X + 1));
    tsc_out_ch('\n');
    return 0;
}
