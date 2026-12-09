#include "runtime.h"

typedef struct { Array_string names; } Box;

static Box Box_new(Array_string a) {
    Box self = {0};
    tsc_array_free_string(&self.names);
    String *_d_0 = (String *)_tsc_arr_data_alloc(a.length * sizeof(String));
    memcpy(_d_0, a.data, a.length * sizeof(String));
    for (size_t _ri_ = 0; _ri_ < a.length; _ri_++) tsc_string_retain(_d_0[_ri_]);
    self.names = (Array_string){.data = _d_0, .length = a.length, .capacity = a.length};
    tsc_array_free_string(&a);
    return self;
}

static void Box_free(Box *self) {
    if (!self) return;
    tsc_array_free_string(&self->names);
}

void _tsc_main(void) {
    String _lit_2[] = {STR_LIT("x"), STR_LIT("y")};
    String *_d_3 = (String*)_tsc_arr_data_alloc(2 * sizeof(String));
    memcpy(_d_3, _lit_2, 2 * sizeof(String));
    Array_string _arrlit_4 = {.data = _d_3, .length = 2, .capacity = 2};
    Box b = Box_new(_arrlit_4);
    tsc_out_string(b.names.data[0]);
    tsc_out_ch('\n');
    tsc_out_string(b.names.data[1]);
    tsc_out_ch('\n');
    Box_free(&b);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
