#include "runtime.h"

typedef struct { int32_t _0; String _1; } Tuple_i32_string;
typedef struct { Tuple_i32_string *data; size_t length; size_t capacity; } Array_Tuple_i32_string;

int main(void) {
    TSC_INIT();
    String _lit_0[] = {STR_LIT("foo"), STR_LIT("bar"), STR_LIT("baz")};
    String *_d_1 = (String*)_tsc_arr_data_alloc(3 * sizeof(String));
    memcpy(_d_1, _lit_0, 3 * sizeof(String));
    Array_string a = {.data = _d_1, .length = 3, .capacity = 3};
    Array_Tuple_i32_string _ent_2 = tsc_array_entries_string(a);
    for (size_t _i_0 = 0; _i_0 < _ent_2.length; _i_0++) {
        const int32_t i = (int32_t)_i_0;
        const String v = _ent_2.data[_i_0]._1;
        tsc_out_i32(i);
        tsc_out_ch('\n');
        tsc_out_string(v);
        tsc_out_ch('\n');
    }
    tsc_array_free_string(&a);
    return 0;
}
