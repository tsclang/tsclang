#include "runtime.h"

static inline bool tsc_array_eq_string(Array_string a, Array_string b) {
    if (a.length != b.length) return false;
    if (a.length == 0) return true;
    for (size_t _i_ = 0; _i_ < a.length; _i_++) { if (!tsc_string_eq(a.data[_i_], b.data[_i_])) return false; } return true;
}

int main(void) {
    TSC_INIT();
    String _lit_0[] = {STR_LIT("a"), STR_LIT("b")};
    String *_d_1 = (String*)_tsc_arr_data_alloc(2 * sizeof(String));
    memcpy(_d_1, _lit_0, 2 * sizeof(String));
    Array_string a = {.data = _d_1, .length = 2, .capacity = 2};
    String _lit_2[] = {STR_LIT("a"), STR_LIT("b")};
    String *_d_3 = (String*)_tsc_arr_data_alloc(2 * sizeof(String));
    memcpy(_d_3, _lit_2, 2 * sizeof(String));
    Array_string b = {.data = _d_3, .length = 2, .capacity = 2};
    String _lit_4[] = {STR_LIT("a"), STR_LIT("c")};
    String *_d_5 = (String*)_tsc_arr_data_alloc(2 * sizeof(String));
    memcpy(_d_5, _lit_4, 2 * sizeof(String));
    Array_string c = {.data = _d_5, .length = 2, .capacity = 2};
    tsc_out_bool(tsc_array_eq_string(a, b));
    tsc_out_ch('\n');
    tsc_out_bool(tsc_array_eq_string(a, c));
    tsc_out_ch('\n');
    tsc_out_bool(!tsc_array_eq_string(a, c));
    tsc_out_ch('\n');
    tsc_array_free_string(&c);
    tsc_array_free_string(&b);
    tsc_array_free_string(&a);
    return 0;
}
