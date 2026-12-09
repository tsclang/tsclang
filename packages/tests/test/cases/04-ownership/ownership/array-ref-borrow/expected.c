#include "runtime.h"

typedef struct { String name; } User;
typedef struct { User *data; size_t length; size_t capacity; } Array_User;

#define tsc_array_free_User(arr) do { Array_User *_a_ = (arr); if (_a_->data) { for (size_t _i_ = 0; _i_ < _a_->length; _i_++) User_free(&_a_->data[_i_]); if (_a_->capacity > 0) _tsc_arr_data_free(_a_->data); } _a_->data = NULL; _a_->length = 0; _a_->capacity = 0; } while(0)
#define tsc_array_push_User(arr, ...) do { Array_User *_a_ = (arr); User _v_ = (__VA_ARGS__); tsc_string_retain(_v_.name); if (_a_->length >= _a_->capacity) { size_t _nc_ = _a_->capacity == 0 ? 8 : _a_->capacity * 2; _a_->data = (User*)_tsc_arr_data_realloc(_a_->data, _nc_ * sizeof(User)); _a_->capacity = _nc_; } _a_->data[_a_->length++] = _v_; } while(0)

static void User_free(User *self) {
    if (!self) return;
    tsc_string_release(self->name);
}

int main(void) {
    TSC_INIT();
    User _lit_0[] = {{0}};
    User *_d_1 = (User*)_tsc_arr_data_alloc(1 * sizeof(User));
    memcpy(_d_1, _lit_0, 1 * sizeof(User));
    Array_User users = {.data = _d_1, .length = 1, .capacity = 1};
    { String _tsc_tmp = STR_LIT("Alice"); tsc_string_release(users.data[0].name); users.data[0].name = _tsc_tmp; }
    const User *u = &users.data[0];
    tsc_out_string(u->name);
    tsc_out_ch('\n');
    tsc_array_free_User(&users);
    return 0;
}
