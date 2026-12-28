#include "runtime.h"

int main(void) {
    TSC_INIT();
    String _lit_0[] = {STR_LIT("a"), STR_LIT("b")};
    String *_d_1 = (String*)_tsc_arr_data_alloc(2 * sizeof(String));
    memcpy(_d_1, _lit_0, 2 * sizeof(String));
    Array_string a = {.data = _d_1, .length = 2, .capacity = 2};
    tsc_out_str(a.length > 0 ? "[ " : "[");
    for (size_t _p_i2 = 0; _p_i2 < a.length; _p_i2++) {
        if (_p_i2 > 0) { tsc_out_str(", "); }
        tsc_out_ch('\'');
        tsc_out_string(a.data[_p_i2]);
        tsc_out_ch('\'');
    }
    tsc_out_str(a.length > 0 ? " ]" : "]");
    tsc_out_ch('\n');
    tsc_array_free_string(&a);
    return 0;
}
